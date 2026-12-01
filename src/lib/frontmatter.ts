export interface SplitMarkdown {
  /** 先頭の `---` から閉じの `---` の行末まで。無ければ空文字 */
  frontmatter: string;
  body: string;
}

// WYSIWYGエディタはYAML front matterを水平線と見出しとして解釈して壊すので、エディタに渡す前に切り離す
export function splitFrontmatter(markdown: string): SplitMarkdown {
  const match = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/.exec(markdown);
  if (!match) return { frontmatter: "", body: markdown };
  return {
    frontmatter: match[0],
    body: markdown.slice(match[0].length),
  };
}

export function joinFrontmatter(frontmatter: string, body: string): string {
  if (frontmatter === "") return body;
  const head = frontmatter.endsWith("\n") ? frontmatter : `${frontmatter}\n`;
  return head + body;
}
