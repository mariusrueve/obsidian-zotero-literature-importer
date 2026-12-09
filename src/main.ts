import { Notice, Plugin } from "obsidian";

export default class ZoteroLiteratureImporter extends Plugin {
  onload(): void {
    this.addCommand({
      id: "check-development-install",
      name: "Check development install",
      callback: () => {
        new Notice("Zotero Literature Importer scaffold loaded.");
      },
    });
  }
}
