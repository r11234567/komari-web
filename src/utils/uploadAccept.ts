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
      const [mainType, subType] = mime.split("/");
      const [fileMainType] = fileType.split("/");
      if (subType === "*" && mainType && fileMainType && mainType === fileMainType) {
        return true;
      }
    }
  }
  return false;
}
