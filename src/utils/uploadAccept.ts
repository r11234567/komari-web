export function matchesAccept(
  file: { name: string; type?: string },
  accept: string | undefined,
): boolean {
  if (!accept || accept.trim() === "") return true;
  const items = accept
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (items.length === 0) return true;
  const name = file.name.toLowerCase();
  const fileType = (file.type || "").split(";")[0].trim().toLowerCase();
  for (const item of items) {
    if (item === "*/*") return true;
    if (item.startsWith(".")) {
      if (name.endsWith(item)) return true;
    } else if (item.includes("/")) {
      const mime = item.split(";")[0].trim();
      if (fileType && fileType === mime) return true;
      const [rawMainType, rawSubType] = mime.split("/");
      const mainType = (rawMainType ?? "").trim();
      const subType = (rawSubType ?? "").trim();
      const normalizedMime = subType ? `${mainType}/${subType}` : mainType;
      if (fileType && fileType === normalizedMime) return true;
      const [fileMainType] = fileType.split("/");
      if (subType === "*" && mainType && fileMainType && mainType === fileMainType.trim()) {
        return true;
      }
    }
  }
  return false;
}
