export interface OutlineItem {
  label: string;
  detail: string;
  line: number;
  level: number;
}

export interface OutlineNode {
  item: OutlineItem;
  key: string;
  children: OutlineNode[];
}

export const buildOutline = (content: string, language: string): OutlineItem[] => {
  const items: OutlineItem[] = [];
  const lines = content.split(/\r?\n/);
  for (let index = 0; index < lines.length && items.length < 300; index += 1) {
    const line = lines[index];
    let match: RegExpMatchArray | null = null;
    let detail = "symbol";
    let level = 0;
    const indent = line.match(/^\s*/)?.[0] ?? "";
    if (language === "markdown") {
      match = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*$/);
      if (match) {
        level = match[1].length - 1;
        items.push({ label: match[2], detail: "heading", line: index + 1, level });
        continue;
      }
    }
    if (language === "go") {
      match = line.match(/^\s*(?:func|type)\s+(?:\([^)]*\)\s*)?([A-Za-z_$][\w$]*)/);
      detail = line.trimStart().startsWith("type") ? "type" : "function";
    } else if (language === "python") {
      match = line.match(/^\s*(?:async\s+)?(def|class)\s+([A-Za-z_$][\w$]*)/);
      detail = match?.[1] === "class" ? "class" : "function";
    } else if (["javascript", "typescript"].includes(language)) {
      match = line.match(
        /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)|^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/,
      );
      detail = line.includes("class ") ? "class" : "symbol";
    } else if (["c", "cpp", "csharp", "java", "php", "rust"].includes(language)) {
      match = line.match(/^\s*(?:pub\s+|public\s+|private\s+|protected\s+|static\s+|async\s+)*(?:class|struct|enum|interface|fn|function|[\w:<>,[\]*&?]+)\s+([A-Za-z_$][\w$]*)\s*(?:\(|\{|<)/);
      detail = /\b(class|struct|enum|interface)\b/.test(line) ? "type" : "function";
    }
    if (match) {
      const label = match[2] ?? match[1];
      if (label && !["if", "for", "while", "switch", "catch"].includes(label)) {
        level = Math.min(6, Math.floor(indent.replace(/\t/g, "    ").length / 2));
        items.push({ label, detail, line: index + 1, level });
      }
    }
  }
  return items;
};

export const buildOutlineTree = (items: OutlineItem[]): OutlineNode[] => {
  const roots: OutlineNode[] = [];
  const stack: OutlineNode[] = [];

  items.forEach((item, index) => {
    const node: OutlineNode = {
      item,
      key: `${index}-${item.line}-${item.label}`,
      children: [],
    };
    while (stack.length > 0 && stack[stack.length - 1].item.level >= item.level) {
      stack.pop();
    }
    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].children.push(node);
    }
    stack.push(node);
  });

  return roots;
};
