const repository = "https://github.com/r11234567/komari";
const mainTree = `${repository}/blob/main/`;
const rawMain = "https://raw.githubusercontent.com/r11234567/komari/main/";

export const forkReadmeURL = `${mainTree}README.md`;
export const forkReadmeRawURL = `${rawMain}README.md`;

export function forkDocumentURL(path: string) {
  return `${mainTree}docs/${path}`;
}

// Resolve relative links in the fetched Markdown against the repository,
// rather than serving them as routes under /admin/about.
export function forkReadmeRelativeURL(url: string, image: boolean) {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) return url;
  const base = image ? rawMain : mainTree;
  if (url.startsWith("#") || url.startsWith("?")) {
    return new URL(url, image ? forkReadmeRawURL : forkReadmeURL).href;
  }
  return new URL(url.replace(/^\/+/, ""), base).href;
}
