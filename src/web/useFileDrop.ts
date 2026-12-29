import { useEffect, useEffectEvent, useState } from "react";

/**
 * Lets a file be dropped anywhere on the page (PAGE-01). Says whether one is being held over it.
 * Every dropped file is taken, even one that isn't wanted, as the browser would otherwise leave
 * the page to open it. So is a link, which some apps, such as VS Code, give in place of the file:
 * the browser would open a tab that only says "blocked".
 */
export function useFileDrop(onDrop: (dropped: File | "folder" | "link") => void): boolean {
  const [isOver, setIsOver] = useState(false);
  const dropped = useEffectEvent(onDrop);

  useEffect(() => {
    const hasFile = (event: DragEvent) => event.dataTransfer?.types.includes("Files");
    // The page's own links are left to the browser.
    let dragged: Node | null = null;
    const start = (event: DragEvent) => (dragged = event.target as Node);
    const end = () => (dragged = null);
    const hasLink = (event: DragEvent) =>
      // If what was dragged has left the page since, the end of that drag was never heard.
      !dragged?.isConnected && event.dataTransfer?.types.includes("text/uri-list");
    const over = (event: DragEvent) => {
      if (hasFile(event)) setIsOver(true);
      else if (!hasLink(event)) return;
      event.preventDefault();
    };
    const leave = (event: DragEvent) => {
      // It's set while moving between two parts of the page.
      if (!event.relatedTarget) setIsOver(false);
    };
    const drop = (event: DragEvent) => {
      if (!hasFile(event)) {
        if (!hasLink(event)) return;
        event.preventDefault();
        return dropped("link");
      }
      event.preventDefault();
      setIsOver(false);
      const { files, items } = event.dataTransfer!;
      // A folder is listed as a file too, but can't be read as one.
      const item = [...items].find(({ kind }) => kind === "file");
      if (files[0]) dropped(item?.webkitGetAsEntry()?.isDirectory ? "folder" : files[0]);
    };
    document.addEventListener("dragstart", start);
    document.addEventListener("dragend", end);
    document.addEventListener("dragover", over);
    document.addEventListener("dragleave", leave);
    document.addEventListener("drop", drop);
    return () => {
      document.removeEventListener("dragstart", start);
      document.removeEventListener("dragend", end);
      document.removeEventListener("dragover", over);
      document.removeEventListener("dragleave", leave);
      document.removeEventListener("drop", drop);
    };
  }, []);

  return isOver;
}
