/** Starts saving a signed link as a file. The link already says "attachment", so the page stays where it is. */
export function saveFromUrl(url: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
