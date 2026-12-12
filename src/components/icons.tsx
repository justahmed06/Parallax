/**
 * Material Symbols Rounded (Apache-2.0, © Google; packaged by @material-symbols/svg-400). Paths are inlined at build time; only
 * the icons imported here are bundled. Icons are decorative (aria-hidden) unless a label is given; icon-only controls must carry
 * their own accessible name.
 */
import add from "@material-symbols/svg-400/rounded/add.svg?raw";
import arrowForward from "@material-symbols/svg-400/rounded/arrow_forward.svg?raw";
import checkCircle from "@material-symbols/svg-400/rounded/check_circle.svg?raw";
import close from "@material-symbols/svg-400/rounded/close.svg?raw";
import contentCopy from "@material-symbols/svg-400/rounded/content_copy.svg?raw";
import dashboard from "@material-symbols/svg-400/rounded/dashboard.svg?raw";
import download from "@material-symbols/svg-400/rounded/download.svg?raw";
import edit from "@material-symbols/svg-400/rounded/edit.svg?raw";
import expandMore from "@material-symbols/svg-400/rounded/keyboard_arrow_down.svg?raw";
import factCheck from "@material-symbols/svg-400/rounded/fact_check.svg?raw";
import gavel from "@material-symbols/svg-400/rounded/gavel.svg?raw";
import help from "@material-symbols/svg-400/rounded/help.svg?raw";
import history from "@material-symbols/svg-400/rounded/history.svg?raw";
import info from "@material-symbols/svg-400/rounded/info.svg?raw";
import lock from "@material-symbols/svg-400/rounded/lock.svg?raw";
import menu from "@material-symbols/svg-400/rounded/menu.svg?raw";
import rocketLaunch from "@material-symbols/svg-400/rounded/rocket_launch.svg?raw";
import schedule from "@material-symbols/svg-400/rounded/schedule.svg?raw";
import search from "@material-symbols/svg-400/rounded/search.svg?raw";
import shield from "@material-symbols/svg-400/rounded/shield.svg?raw";
import travelExplore from "@material-symbols/svg-400/rounded/travel_explore.svg?raw";
import warning from "@material-symbols/svg-400/rounded/warning.svg?raw";

const pathOf = (svg: string) => svg.match(/\sd="([^"]+)"/)?.[1] ?? "";

const ICONS = {
  add, arrow_forward: arrowForward, check_circle: checkCircle, close, content_copy: contentCopy, dashboard, download, edit, expand_more: expandMore,
  fact_check: factCheck, gavel, help, history, info, lock, menu, rocket_launch: rocketLaunch, schedule, search, shield, travel_explore: travelExplore, warning,
} as const;
const PATHS = Object.fromEntries(Object.entries(ICONS).map(([k, v]) => [k, pathOf(v)])) as Record<IconName, string>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 20, label, className = "" }: { name: IconName; size?: number; label?: string; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 -960 960 960" fill="currentColor" className={`shrink-0 ${className}`}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true, focusable: false })}>
      <path d={PATHS[name]} />
    </svg>
  );
}
