export const SAFE_CHART_IDENT = /^[a-zA-Z0-9_-]+$/;
export const SAFE_CHART_COLOR =
  /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,32}|(?:rgb|rgba|hsl|hsla|oklch|lab|lch|color-mix|var)\((?:[a-zA-Z0-9_.,%\s/-]|var\(--[a-zA-Z0-9_-]+\))+\))$/;

const THEMES = { light: "", dark: ".dark" } as const;

export type ChartStyleConfig = Record<
  string,
  {
    color?: string;
    theme?: Partial<Record<keyof typeof THEMES, string>>;
  }
>;

export function sanitizeChartId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  return `chart-${cleaned || "default"}`;
}

export function buildChartStyleCss(id: string, config: ChartStyleConfig): string | null {
  if (!SAFE_CHART_IDENT.test(id)) {
    return null;
  }
  const colorConfig = Object.entries(config).filter(
    ([key, itemConfig]) =>
      SAFE_CHART_IDENT.test(key) && Boolean(itemConfig.theme || itemConfig.color),
  );
  if (!colorConfig.length) {
    return null;
  }

  let hasDeclaration = false;
  const blocks = Object.entries(THEMES).map(([theme, prefix]) => {
    const declarations = colorConfig
      .map(([key, itemConfig]) => {
        const rawColor =
          itemConfig.theme?.[theme as keyof typeof THEMES] || itemConfig.color;
        const color = typeof rawColor === "string" ? rawColor.trim() : "";
        if (!color || !SAFE_CHART_COLOR.test(color)) {
          return null;
        }
        hasDeclaration = true;
        return `  --color-${key}: ${color};`;
      })
      .filter(Boolean)
      .join("\n");
    return declarations ? `\n${prefix} [data-chart=${id}] {\n${declarations}\n}\n` : "";
  });

  return hasDeclaration ? blocks.filter(Boolean).join("\n") : null;
}
