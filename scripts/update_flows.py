"""
Keep the animated walk-throughs and the pages that show them in step.

A lesson is animated when its folder holds a `flow.json` next to the README.md.
On the website, site-assets/javascripts/dataflow.js plays it; the scene format is
described there. GitHub runs no scripts, so each animated README also gets a
generated block between `<!-- flow:start -->` and `<!-- flow:end -->`: a link to
the animation and the same steps as text. ANIMATED_LESSONS.md lists them all.

To animate a lesson, write its flow.json, put the two markers into the README
where the animation belongs (best right after the text and the still diagram
that explain the same thing), and run:

    python scripts/update_flows.py

Use `--check` to only report problems. verify.py runs the same checks in CI, and
build_docs.py uses this module to put the player into the pages of the site.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from update_nav import title, write

ROOT = Path(__file__).resolve().parent.parent
GALLERY = "ANIMATED_LESSONS.md"
START, END = "<!-- flow:start -->", "<!-- flow:end -->"
BLOCK_RE = re.compile(re.escape(START) + r".*?" + re.escape(END), re.S)
GITHUB_ONLY = "<!-- github:start -->", "<!-- github:end -->"

# "app->>cache: GET user:42", as in dataflow.js
SEND_RE = re.compile(r"^\s*([\w,\s]+?)\s*(?:-->>|->>|-x)\s*([\w,\s]+?)\s*(?:\*\d+)?\s*:\s*(.*)$")

# Every field a scene may have. A misspelt one would be ignored without a word.
FIELDS = {
    "scene": "title idea grid gridTall row rowTall ring meters nodes bend bendTall cases",
    "node": "label kind sub at tall wideTall slots slotsTall gauge deg hue depth depthTall",
    "meter": "label unit blank warn",
    "case": "name intro layout axis panels start meter steps why",
    "layout": "grid gridTall row rowTall at tall wideTall boxWidth narrow",
    "step": "title phase say do first set meter time ask",
    "state": "tone note badge store add drop level gauge",
    "question": "q options answer why",
    "closing question": "q a",
    "time line": "from to every unit rows",
    "panel": "label holds",
}
REQUIRED = {
    "scene": "title idea nodes cases",
    "node": "label kind",
    "meter": "label",
    "case": "name intro steps why",
    "step": "title say",
    "question": "q options answer why",
    "closing question": "q a",
    "time line": "to every unit rows",
    "panel": "label holds",
}
TONES = {"", "good", "bad", "off", "gone", "plain"}
PLAYER = ROOT / "site-assets/javascripts/dataflow.js"
ICONS = set(re.findall(r"^    (\w+): \"M", PLAYER.read_text(encoding="utf-8"), re.M)) | {"key"}  # a key on a ring has none
LONGEST = {"title": 32, "say": 240, "label": 26, "name": 26, "option": 36}


# ---------- reading ----------

def flow_files() -> list[Path]:
    """Every flow.json in reading order: the levels first, then the designs."""
    return sorted(ROOT.glob("*/*/flow.json"), key=lambda p: (not p.parent.parent.name.startswith("Level"), p.as_posix()))


def load(path: Path) -> dict:
    def no_twins(pairs: list[tuple[str, object]]) -> dict:
        names = [name for name, _ in pairs]
        twins = {name for name in names if names.count(name) > 1}
        if twins:
            raise ValueError(f"{', '.join(sorted(twins))} is given twice in one object")
        return dict(pairs)

    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=no_twins)


def messages(step: dict) -> list[tuple[list[str], str]]:
    """The messages of a step as (boxes, label)."""
    found = []
    do = step.get("do", [])
    for part in [do] if isinstance(do, str) else do:
        for text in [part] if isinstance(part, str) else part:
            match = SEND_RE.match(text)
            if not match:
                raise ValueError(f"cannot read the message `{text}`")
            boxes = [name.strip() for side in match.groups()[:2] for name in side.split(",") if name.strip()]
            found.append((boxes, match.group(3)))
    return found


# ---------- checking ----------

def check_scene(scene: dict) -> list[str]:
    """Everything about a scene that can be wrong without a look at the picture."""
    bad: list[str] = []

    def fields(what: str, value: dict, where: str) -> None:
        allowed = set(FIELDS[what].split())
        bad.extend(f"{where}: unknown field `{name}`" for name in value if name not in allowed)
        bad.extend(f"{where}: {name} is missing" for name in REQUIRED.get(what, "").split() if not value.get(name) and value.get(name) != 0)

    def short(what: str, text: str, where: str) -> None:
        if len(text) > LONGEST[what]:
            bad.append(f"{where}: {what} is longer than {LONGEST[what]} characters: `{text}`")

    fields("scene", scene, "scene")
    if bad:
        return bad
    nodes, meters = scene["nodes"], scene.get("meters", {})
    for name, node in nodes.items():
        fields("node", node, f"box {name}")
        if node.get("kind") not in ICONS:
            bad.append(f"box {name}: there is no icon `{node.get('kind')}`")
        if ("deg" if scene.get("ring") else "at") not in node:
            bad.append(f"box {name}: has no place in the picture")
    for name, meter in meters.items():
        fields("meter", meter, f"counter {name}")

    def boxes(names, where: str) -> set[str]:
        bad.extend(f"{where}: `{name}` is not a box" for name in names if name not in nodes)
        return {name for name in names if name in nodes}

    def change(patch: dict | None, where: str) -> set[str]:
        known = boxes(patch or {}, where)
        for name in known:
            state = patch[name]
            fields("state", state, f"{where}, box {name}")
            if state.get("tone", "") not in TONES:
                bad.append(f"{where}, box {name}: unknown tone `{state['tone']}`")
            if state.get("level") is not None and "gauge" not in nodes[name]:
                bad.append(f"{where}, box {name}: a level needs a gauge")
            if {"store", "add", "drop"} & state.keys() and "slots" not in nodes[name]:
                bad.append(f"{where}, box {name}: stored items need slots")
        return known

    for pair in [*scene.get("bend", {}), *scene.get("bendTall", {})]:
        boxes(pair.split("~"), "bend")

    everywhere: set[str] = set()
    questions = 0
    names = [case.get("name") for case in scene["cases"]]
    if len(set(names)) < len(names):
        bad.append("two cases have the same name")
    for case in scene["cases"]:
        here = f"case `{case.get('name')}`"
        fields("case", case, here)
        if not case.get("steps"):
            continue
        short("name", case["name"], here)
        fields("closing question", case.get("why", {}), f"{here}, closing question")
        used = change(case.get("start"), f"{here}, start")
        axis, now = case.get("axis"), 0
        if axis:
            fields("time line", axis, f"{here}, time line")
            now = axis.get("from", 0)
        for panel in case.get("panels", []):
            fields("panel", panel, f"{here}, panel")
            boxes(panel.get("holds", []), f"{here}, panel")
        for n, step in enumerate(case["steps"], 1):
            where = f"{here}, step {n}"
            fields("step", step, where)
            short("title", step.get("title", ""), where)
            short("say", step.get("say", ""), where)
            if not re.search(r"[.!?”]$", step.get("say", ".")):
                bad.append(f"{where}: the caption does not end like a sentence")
            try:
                for ends, label in messages(step):
                    used |= boxes(ends, where)
                    short("label", label, where)
            except ValueError as error:
                bad.append(f"{where}: {error}")
            used |= change(step.get("first"), where) | change(step.get("set"), where)
            bad.extend(f"{where}: `{name}` is not a counter" for name in step.get("meter", {}) if name not in meters)
            if "time" in step:
                if not axis:
                    bad.append(f"{where}: a time needs a time line")
                elif not now <= step["time"] <= axis["to"]:
                    bad.append(f"{where}: the clock goes from {now} to {step['time']}")
                now = step["time"]
            if "ask" in step:
                questions += 1
                ask = step["ask"]
                fields("question", ask, f"{where}, question")
                options = ask.get("options", [])
                if not (len(options) > 1 and 0 <= ask.get("answer", -1) < len(options)):
                    bad.append(f"{where}: the question has no valid answer")
                for option in options:
                    short("option", option, f"{where}, question")
        bad.extend(f"{here}: `{name}` is not a counter" for name in case.get("meter", {}) if name not in meters)
        everywhere |= used
        if not scene.get("ring"):
            bad.extend(f"{here}: {text}" for text in check_places(scene, case, used))
    if not scene.get("ring"):
        bad.extend(f"box {name}: no case uses it" for name in nodes if name not in everywhere)
    if not questions:
        bad.append("no step asks the reader to predict what happens")
    return bad


def check_places(scene: dict, case: dict, used: set[str]) -> list[str]:
    """Boxes have to be inside the picture and apart, on a wide screen and on a phone."""
    own, bad = case.get("layout", {}), []
    for group in ("at", "tall", "wideTall"):
        bad += [f"layout: `{name}` is not a box" for name in own.get(group, {}) if name not in scene["nodes"]]
    wide = own.get("grid") or scene["grid"]
    phone = own.get("gridTall") or ("grid" not in own and scene.get("gridTall")) or wide[::-1]
    for screen, (columns, rows) in (("wide screen", wide), ("phone", phone)):
        taken: dict[tuple, str] = {}
        for name in sorted(used):
            node, moved = scene["nodes"][name], own.get("at", {}).get(name)
            spot = moved or node["at"]
            if screen == "phone":
                spot = own.get("tall", {}).get(name) or (not moved and node.get("tall")) or spot[::-1]
            if not (0 <= spot[0] <= columns - 1 + 0.01 and 0 <= spot[1] <= rows - 1 + 0.5):
                bad.append(f"box {name} is outside the picture on a {screen}")
            if tuple(spot) in taken:
                bad.append(f"boxes {taken[tuple(spot)]} and {name} share a place on a {screen}")
            taken[tuple(spot)] = name
    return bad


def problems() -> list[str]:
    """All problems with scenes, and all pages that no longer match them."""
    found: list[str] = []
    animated = set()
    for path in flow_files():
        name = path.relative_to(ROOT).as_posix()
        animated.add(path.parent)
        try:
            broken = check_scene(load(path))
        except (ValueError, KeyError, TypeError) as error:
            broken = [f"cannot be read: {error}"]
        found += [f"{name}: {text}" for text in broken]
    if found:
        return found  # pages are written from the scenes, so these come first
    for readme in sorted(ROOT.glob("*/*/README.md")):
        blocks = readme.read_text(encoding="utf-8").count(START)
        if blocks != (readme.parent in animated):
            found.append(f"{readme.relative_to(ROOT).as_posix()}: has {blocks} `{START}` and {'a' if readme.parent in animated else 'no'} flow.json")
    if not found:
        found = [f"{path.relative_to(ROOT).as_posix()}: out of date, run python scripts/update_flows.py" for path, text in pages().items() if text != (path.read_text(encoding="utf-8") if path.exists() else "")]
    return found


# ---------- writing ----------

def site_url() -> str:
    return re.search(r"^site_url:\s*(\S+)", (ROOT / "mkdocs.yml").read_text(encoding="utf-8"), re.M).group(1)


def lesson_name(folder: Path) -> str:
    return re.sub(r"^Design\s+(?:an?\s+|the\s+)?", "", title(folder / "README.md"))


def as_text(scene: dict) -> str:
    """The whole walk-through as numbered steps, for GitHub, screen readers and anyone who prefers to read."""
    def plain(text: str) -> str:
        return re.sub(r"([*<])", r"\\\1", text)

    def heading(text: str) -> str:
        return f"**{plain(text if text[-1] in '.!?' else text + '.')}**"

    parts = []
    for case in scene["cases"]:
        parts.append(f"{heading(case['name'])} {plain(case['intro'])}")
        steps = []
        for n, step in enumerate(case["steps"], 1):
            phase = f"{step['phase']}. " if "phase" in step else ""
            steps.append(f"{n}. {heading(step['title'])} {plain(phase + step['say'])}")
        parts.append("\n".join(steps))
        parts.append(f"*{plain(case['why']['q'])}* {plain(case['why']['a'])}")
    return "\n\n".join(parts)


def readme_block(scene: dict, folder: Path) -> str:
    link = f"{site_url()}{folder.relative_to(ROOT).as_posix()}/#watch"
    return "\n\n".join([
        START,
        '<a id="watch"></a>',
        f"### 🎬 Watch It Move: {scene['title']}",
        f"▶️ **[Play the animation on the website]({link})** and step through it one message at a time.",
        "<details>\n<summary>The same steps as text</summary>",
        as_text(scene),
        "</details>",
        END,
    ])


def site_block(scene: dict) -> str:
    """What the website shows instead: the player, with its scene right in the page."""
    data = json.dumps(scene, ensure_ascii=False, separators=(",", ":"))
    for char in "<>&":
        data = data.replace(char, f"\\u{ord(char):04x}")  # nothing in it may look like markup
    return "\n\n".join([
        f"### 🎬 Watch It Move: {scene['title']} {{#watch}}",
        '<div class="dataflow" data-search-exclude="true">\n'
        f'<script type="application/json">{data}</script>\n'
        "<noscript>The animation needs JavaScript. The same steps follow as text.</noscript>\n"
        "</div>",
        '<details class="dataflow-text" markdown="1" data-search-exclude="true">\n<summary>The same steps as text</summary>',
        as_text(scene),
        "</details>",
    ])


def for_site(text: str, src_rel: str) -> str:
    """Swap the README's block for the player, and point to it from the top of the page."""
    text = re.sub(re.escape(GITHUB_ONLY[0]) + r".*?" + re.escape(GITHUB_ONLY[1]) + r"\n*", "", text, flags=re.S)
    path = (ROOT / src_rel).parent / "flow.json"
    if START not in text or not path.exists():
        return text
    scene = load(path)
    text = BLOCK_RE.sub(lambda _: site_block(scene), text, count=1)
    hint = "🎬 **This lesson moves.** [Watch the animation](#watch) once you have read how it works.\n\n"
    return re.sub(r"^\*\*(?:Level|Difficulty):\*\*", lambda match: hint + match.group(0), text, count=1, flags=re.M)


def gallery() -> str:
    """The list of all animated lessons, one block of cards per level."""
    levels: dict[Path, list[str]] = {}
    for path in flow_files():
        folder, scene = path.parent, load(path)
        steps = sum(len(case["steps"]) for case in scene["cases"])
        levels.setdefault(folder.parent, []).append(
            f"-   **[{lesson_name(folder)}]({folder.relative_to(ROOT).as_posix()}/README.md#watch)**\n\n"
            f"    {scene['idea']}\n\n"
            f"    *{len(scene['cases'])} cases · {steps} steps*\n"
        )
    blocks = "\n".join(
        f"## {title(level / 'README.md')}\n\n<div class=\"grid cards\" markdown>\n\n" + "\n".join(cards) + "\n</div>\n"
        for level, cards in levels.items()
    )
    return f"""# 🎬 Animated Lessons

> Boxes stay where they are, and data moves between them. Step through the main idea of a lesson one message at a time, guess what comes next, and try what happens when something breaks.

**How to use them:** press **Next** and watch where the message goes. Some steps ask you a question first: decide before you look. Then pick another case above the picture and see what changes. The keys ← and → work as well.

{GITHUB_ONLY[0]}

**You are reading this on GitHub,** where nothing moves. Open [the same page on the website]({site_url()}{GALLERY.removesuffix('.md')}/) to see the animations, or follow a link below for the steps as text.

{GITHUB_ONLY[1]}

{blocks}"""


def pages() -> dict[Path, str]:
    """Every page that contains generated text, as it should be."""
    result = {}
    for path in flow_files():
        readme = path.parent / "README.md"
        text = readme.read_text(encoding="utf-8")
        result[readme] = BLOCK_RE.sub(lambda _: readme_block(load(path), path.parent), text, count=1)
    result[ROOT / GALLERY] = gallery()
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="report problems and exit 1 without writing")
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    found = problems()
    stale = [text for text in found if "out of date" in text]
    if not args.check and len(stale) == len(found):
        for path, text in pages().items():
            write(path, text)
        found = []
    print(f"animated lessons: {len(flow_files())}, {len(stale)} pages {'out of date' if args.check else 'updated'}")
    for text in found:
        print(f"   {text}")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
