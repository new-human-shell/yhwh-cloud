import { Icon, Select } from "@silverbulletmd/silverbullet/ui";

const icons: Record<string, string> = {
  Box: "box",
  Publish: "globe",
  Appearance: "palette",
  Editor: "text-cursor-input",
  Layout: "panels-top-left",
  "Smart Quotes": "quote",
  Sync: "refresh-cw",
  Indexing: "list-tree",
  Query: "database",
  Journal: "calendar-days",
  GitHub: "git-branch",
  Capture: "notebook-pen",
  Widgets: "blocks",
};

const tools = [
  { label: "Libraries", icon: "library", command: "Library: Manager" },
  { label: "Scripts", icon: "code-xml", command: "Workbench: Scripts" },
  { label: "Styles", icon: "paintbrush", command: "Workbench: Styles" },
  { label: "Schemas", icon: "table-properties", command: "Workbench: Schema" },
  { label: "Maintenance", icon: "wrench", command: "Workbench: Maintenance" },
];

export function SettingsNav(props: {
  categories: string[];
  narrow: boolean;
  phone?: boolean;
  category?: string;
  hotkeys: boolean;
  select: (category?: string) => void;
  showHotkeys: () => void;
  run: (command: string) => void;
}) {
  const { category, categories, hotkeys, select, showHotkeys, run } = props;
  const items = [
    {
      label: "All settings",
      icon: "sliders-horizontal",
      action: () => select(),
    },
    ...categories.map((name) => ({
      label: name,
      icon: icons[name] ?? "puzzle",
      action: () => select(name),
    })),
    { label: "Hotkeys", icon: "keyboard", action: showHotkeys },
  ];
  const active = hotkeys
    ? items.length - 1
    : categories.indexOf(category ?? "") + 1;
  if (props.narrow) {
    return (
      <Select
        aria-label="Configuration sections"
        value={String(active)}
        onChange={(e) => {
          const index = e.currentTarget.selectedIndex;
          if (index < items.length) items[index].action();
          else {
            e.currentTarget.selectedIndex = active;
            run(tools[index - items.length].command);
          }
        }}
      >
        {items.map(({ label }, index) => (
          <option key={label} value={String(index)}>
            {label}
          </option>
        ))}
        <optgroup label="Tools">
          {tools.map(({ label }) => (
            <option key={label}>{label}</option>
          ))}
        </optgroup>
      </Select>
    );
  }
  return (
    <nav
      className="yh-settings-nav"
      data-phone={props.phone || undefined}
      aria-label="Configuration sections"
    >
      <h2>Settings</h2>
      {items.map(({ label, icon, action }, i) => (
        <button
          key={label}
          type="button"
          onClick={action}
          aria-current={!props.phone && i === active ? "page" : undefined}
        >
          <Icon name={icon} size={16} /> {label}
          {props.phone && (
            <Icon name="chevron-right" size={16} class="yh-settings-jump" />
          )}
        </button>
      ))}
      <h3>Tools</h3>
      {tools.map(({ label, icon, command }) => (
        <button key={command} type="button" onClick={() => run(command)}>
          <Icon name={icon} size={16} /> {label}
          <Icon name="arrow-up-right" size={14} class="yh-settings-jump" />
        </button>
      ))}
    </nav>
  );
}
