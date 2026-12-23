"""
MkDocs hooks: two adjustments to how the lessons are rendered on the site.

They live in a hook because `!!python/name:` in mkdocs.yml can only point at
modules Python can import, and the plain `mkdocs` command used by CI and Docker
does not have this repo on its import path.
"""

from __future__ import annotations

from markdown import Extension
from pymdownx.superfences import fence_div_format


def mermaid_fence(source, language, class_name, options, md, **kwargs) -> str:
    """The stock div formatter plus the attribute that keeps a block out of search.

    Without it, search results showed diagram source such as `flowchart LR A["API
    Gateway"] --> F`. The search plugin drops the attribute again after indexing.
    """
    kwargs["attrs"] = {**kwargs["attrs"], "data-search-exclude": "true"}
    return fence_div_format(source, language, class_name, options, md, **kwargs)


class KeepListNumbers(Extension):
    """Let a numbered list start at the number it was written with.

    A list that resumes after a code block or a collapsible answer is a new list
    to Python-Markdown, which starts every list at 1. The built-in `sane_lists`
    changes that too, but it also turns bullets nested under a step with three
    spaces (fine on GitHub, used in several lessons) into run-on text.
    """

    def extendMarkdown(self, md) -> None:
        md.parser.blockprocessors["olist"].LAZY_OL = False


def on_config(config) -> None:
    for fence in config.mdx_configs["pymdownx.superfences"]["custom_fences"]:
        if fence["name"] == "mermaid":
            fence["format"] = mermaid_fence
    config.markdown_extensions.append(KeepListNumbers())
