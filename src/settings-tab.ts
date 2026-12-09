// Settings tab: vault folders and the Zotero local API port.
import { type App, type Plugin, PluginSettingTab, Setting } from "obsidian";
import { DEFAULT_SETTINGS, folderProblem, normalizeFolder, portProblem, type Layout, type Settings } from "./settings.ts";

export interface SettingsHost extends Plugin {
  settings: Settings;
  saveSettings(): Promise<void>;
}

const FOLDERS: { key: keyof Layout; name: string; desc: string }[] = [
  { key: "notes", name: "Note folder", desc: "Where new literature notes are created. Leave empty for the vault root." },
  { key: "pdfs", name: "PDF folder", desc: "Where copies of Zotero PDFs are stored." },
  { key: "fulltext", name: "Full-text folder", desc: "Where extracted PDF text is written." },
];

export class SettingsTab extends PluginSettingTab {
  private readonly host: SettingsHost;

  constructor(app: App, host: SettingsHost) {
    super(app, host);
    this.host = host;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    for (const { key, name, desc } of FOLDERS) {
      const setting = new Setting(containerEl).setName(name);
      const help = `${desc} Changes apply to new files; existing notes and their links stay where they are.`;
      setting.setDesc(help);
      setting.addText((text) =>
        text
          .setPlaceholder(DEFAULT_SETTINGS[key] || "Vault root")
          .setValue(this.host.settings[key])
          .onChange(async (value) => {
            const problem = folderProblem(value);
            setting.setDesc(problem ? `${problem} The previous folder is kept.` : help);
            setting.descEl.toggleClass("mod-warning", problem !== null);
            if (problem) return;
            this.host.settings[key] = normalizeFolder(value);
            await this.host.saveSettings();
          }),
      );
    }

    const portHelp = "Port of Zotero's local API. Change it only if you changed Zotero's port.";
    const port = new Setting(containerEl).setName("Zotero port").setDesc(portHelp);
    port.addText((text) =>
      text
        .setPlaceholder(String(DEFAULT_SETTINGS.port))
        .setValue(String(this.host.settings.port))
        .onChange(async (value) => {
          const problem = portProblem(value);
          port.setDesc(problem ? `${problem} The previous port is kept.` : portHelp);
          port.descEl.toggleClass("mod-warning", problem !== null);
          if (problem) return;
          this.host.settings.port = Number(value.trim());
          await this.host.saveSettings();
        }),
    );
  }
}
