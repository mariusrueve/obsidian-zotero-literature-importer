// Settings tab: vault folders and the Zotero local API port, as declarative definitions.
import { type App, type Plugin, PluginSettingTab, type SettingDefinitionItem } from "obsidian";
import { DEFAULT_SETTINGS, folderProblem, normalizeFolder, portProblem, type Layout, type Settings } from "./settings.ts";

export interface SettingsHost extends Plugin {
  settings: Settings;
  saveSettings(): Promise<void>;
}

const APPLIES = "Changes apply to new files; existing notes and their links stay where they are.";

const FOLDERS: { key: keyof Layout; name: string; desc: string }[] = [
  { key: "notes", name: "Note folder", desc: "Where new literature notes are created." },
  { key: "pdfs", name: "PDF folder", desc: "Where copies of Zotero PDFs are stored." },
  { key: "fulltext", name: "Full-text folder", desc: "Where extracted PDF text is written." },
];

const isFolderKey = (key: string): key is keyof Layout => FOLDERS.some((f) => f.key === key);

export class SettingsTab extends PluginSettingTab {
  private readonly host: SettingsHost;

  constructor(app: App, host: SettingsHost) {
    super(app, host);
    this.host = host;
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      ...FOLDERS.map(({ key, name, desc }) => ({
        name,
        desc: `${desc} Empty is the vault root. ${APPLIES}`,
        control: {
          type: "folder" as const,
          key,
          includeRoot: true,
          placeholder: DEFAULT_SETTINGS[key],
          validate: (value: string) => folderProblem(value) ?? undefined,
        },
      })),
      {
        name: "Zotero port",
        desc: "Port of Zotero's local API. Change it only if you changed Zotero's port.",
        control: {
          type: "number",
          key: "port",
          min: 1,
          max: 65535,
          step: 1,
          placeholder: String(DEFAULT_SETTINGS.port),
          validate: (value: number) => portProblem(String(value)) ?? undefined,
        },
      },
    ];
  }

  getControlValue(key: string): unknown {
    return this.host.settings[key as keyof Settings];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    if (isFolderKey(key) && typeof value === "string" && folderProblem(value) === null) {
      this.host.settings[key] = normalizeFolder(value);
    } else if (key === "port" && portProblem(String(value)) === null) {
      this.host.settings.port = Number(value);
    } else {
      return;
    }
    await this.host.saveSettings();
  }
}
