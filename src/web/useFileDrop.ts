import { useEffect, useEffectEvent, useState } from "react";

/**
 * Lets a file be dropped anywhere on the page (PAGE-01). Says whether one is being held over it.
 * Every dropped file is taken, even one that isn't wanted, as the browser would otherwise leave
 * the page to open it.
 */
export function useFileDrop(onDrop: (file: File, isFolder: boolean) => void): boolean {
  const [isOver, setIsOver] = useState(false);
  const dropped = useEffectEvent(onDrop);

  useEffect(() => {
    const hasFile = (event: DragEvent) => event.dataTransfer?.types.includes("Files");
    const over = (event: DragEvent) => {
      if (!hasFile(event)) return;
      event.preventDefault();
      setIsOver(true);
    };
    const leave = (event: DragEvent) => {
      // It's set while moving between two parts of the page.
      if (!event.relatedTarget) setIsOver(false);
    };
    const drop = (event: DragEvent) => {
      if (!hasFile(event)) return;
      event.preventDefault();
      setIsOver(false);
      const { files, items } = event.dataTransfer!;
      // A folder is listed as a file too, but can't be read as one.
      const item = [...items].find(({ kind }) => kind === "file");
      if (files[0]) dropped(files[0], item?.webkitGetAsEntry()?.isDirectory ?? false);
    };
    document.addEventListener("dragover", over);
    document.addEventListener("dragleave", leave);
    document.addEventListener("drop", drop);
    return () => {
      document.removeEventListener("dragover", over);
      document.removeEventListener("dragleave", leave);
      document.removeEventListener("drop", drop);
    };
  }, []);

  return isOver;
}
