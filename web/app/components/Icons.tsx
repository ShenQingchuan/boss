/**
 * Centralized icon exports backed by Kubai Icons (`kubai-icons-react`).
 * Uses direct subpath imports (`kubai-icons-react/icons/*` and `kubai-icons-react/line/icons/*`)
 * so Vite never parses the 13,000+ barrel modules and bundles only the icons actually rendered.
 */
import type { KubaiIconComponent, KubaiIconProps } from 'kubai-icons-react';
import KbArchive from 'kubai-icons-react/icons/archive';
import KbCircleAlert from 'kubai-icons-react/icons/circle-alert';
import KbCircleCheck from 'kubai-icons-react/icons/circle-check';
import KbCirclePlus from 'kubai-icons-react/icons/circle-plus';
import KbEye from 'kubai-icons-react/icons/eye';
import KbEyeOff from 'kubai-icons-react/icons/eye-off';
import KbFileCode from 'kubai-icons-react/icons/file-code';
import KbFileText from 'kubai-icons-react/icons/file-text';
import KbFolder from 'kubai-icons-react/icons/folder';
import KbFolderOpen from 'kubai-icons-react/icons/folder-open';
import KbFolderPlus from 'kubai-icons-react/icons/folder-plus';
import KbGitBranch from 'kubai-icons-react/icons/git-branch';
import KbHardDrive from 'kubai-icons-react/icons/hard-drive';
import KbHome from 'kubai-icons-react/icons/home';
import KbKanban from 'kubai-icons-react/icons/kanban';
import KbLanguages from 'kubai-icons-react/icons/languages';
import KbLaptop from 'kubai-icons-react/icons/laptop';
import KbLayers from 'kubai-icons-react/icons/layers';
import KbLayoutDashboard from 'kubai-icons-react/icons/layout-dashboard';
import KbMessageSquare from 'kubai-icons-react/icons/message-square';
import KbMonitor from 'kubai-icons-react/icons/monitor';
import KbMoon from 'kubai-icons-react/icons/moon';
import KbPalette from 'kubai-icons-react/icons/palette';
import KbPenTool from 'kubai-icons-react/icons/pen-tool';
import KbPencil from 'kubai-icons-react/icons/pencil';
import KbPresentation from 'kubai-icons-react/icons/presentation';
import KbSave from 'kubai-icons-react/icons/save';
import KbSearch from 'kubai-icons-react/icons/search';
import KbSend from 'kubai-icons-react/icons/send';
import KbSparkles from 'kubai-icons-react/icons/sparkles';
import KbSun from 'kubai-icons-react/icons/sun';
import KbTrash from 'kubai-icons-react/icons/trash';
import KbTriangleAlert from 'kubai-icons-react/icons/triangle-alert';
import KbWrench from 'kubai-icons-react/icons/wrench';

import KbLineArrowLeft from 'kubai-icons-react/line/icons/arrow-left';
import KbLineArrowUp from 'kubai-icons-react/line/icons/arrow-up';
import KbLineArrowUpRight from 'kubai-icons-react/line/icons/arrow-up-right';
import KbLineCheck from 'kubai-icons-react/line/icons/check';
import KbLineChevronDown from 'kubai-icons-react/line/icons/chevron-down';
import KbLineChevronRight from 'kubai-icons-react/line/icons/chevron-right';
import KbLineDownload from 'kubai-icons-react/line/icons/download';
import KbLineExternalLink from 'kubai-icons-react/line/icons/external-link';
import KbLineLayoutGrid from 'kubai-icons-react/line/icons/layout-grid';
import KbLineList from 'kubai-icons-react/line/icons/list';
import KbLinePanelLeftClose from 'kubai-icons-react/line/icons/panel-left-close';
import KbLinePanelLeftOpen from 'kubai-icons-react/line/icons/panel-left-open';
import KbLinePanelRightClose from 'kubai-icons-react/line/icons/panel-right-close';
import KbLinePanelRightOpen from 'kubai-icons-react/line/icons/panel-right-open';
import KbLinePlus from 'kubai-icons-react/line/icons/plus';
import KbLineRotateCcw from 'kubai-icons-react/line/icons/rotate-ccw';
import KbLineRotateCw from 'kubai-icons-react/line/icons/rotate-cw';
import KbLineX from 'kubai-icons-react/line/icons/x';

function wrapLayered(Icon: KubaiIconComponent) {
  return function BossLayeredIcon({
    size = 18,
    variant,
    trigger = 'auto',
    ...props
  }: KubaiIconProps) {
    return <Icon size={size} variant={variant} trigger={trigger} {...props} />;
  };
}

function wrapLine(Icon: KubaiIconComponent, defaultTrigger: KubaiIconProps['trigger'] = 'auto') {
  return function BossLineGlyph({
    size = 15,
    strokeWidth = 1.9,
    trigger = defaultTrigger,
    ...props
  }: KubaiIconProps) {
    return <Icon size={size} strokeWidth={strokeWidth} trigger={trigger} {...props} />;
  };
}

export const ArchiveIcon = wrapLayered(KbArchive);
export const ArrowLeftIcon = wrapLine(KbLineArrowLeft);
export const ArrowUpIcon = wrapLine(KbLineArrowUp);
export const ArrowUpRightIcon = wrapLine(KbLineArrowUpRight);
export const CheckIcon = wrapLine(KbLineCheck, 'none');
export const ChevronDownIcon = wrapLine(KbLineChevronDown);
export const ChevronRightIcon = wrapLine(KbLineChevronRight);
export const CircleAlertIcon = wrapLayered(KbCircleAlert);
export const CircleCheckIcon = wrapLayered(KbCircleCheck);
export const CirclePlusIcon = wrapLayered(KbCirclePlus);
export const DownloadIcon = wrapLine(KbLineDownload);
export const ExternalLinkIcon = wrapLine(KbLineExternalLink);
export const EyeIcon = wrapLayered(KbEye);
export const EyeOffIcon = wrapLayered(KbEyeOff);
export const FileCodeIcon = wrapLayered(KbFileCode);
export const FileTextIcon = wrapLayered(KbFileText);
export const FolderIcon = wrapLayered(KbFolder);
export const FolderCodeIcon = wrapLayered(KbFolderOpen);
export const FolderOpenIcon = wrapLayered(KbFolderOpen);
export const FolderPlusIcon = wrapLayered(KbFolderPlus);
export const GitBranchIcon = wrapLayered(KbGitBranch);
export const HardDriveIcon = wrapLayered(KbHardDrive);
export const HomeIcon = wrapLayered(KbHome);
export const KanbanIcon = wrapLayered(KbKanban);
export const LanguagesIcon = wrapLayered(KbLanguages);
export const LaptopIcon = wrapLayered(KbLaptop);
export const LayersIcon = wrapLayered(KbLayers);
export const LayoutDashboardIcon = wrapLayered(KbLayoutDashboard);
export const LayoutGridIcon = wrapLine(KbLineLayoutGrid);
export const ListIcon = wrapLine(KbLineList);
export const MessageSquareIcon = wrapLayered(KbMessageSquare);
export const MonitorIcon = wrapLayered(KbMonitor);
export const MoonIcon = wrapLayered(KbMoon);
export const PaletteIcon = wrapLayered(KbPalette);
export const PanelLeftCloseIcon = wrapLine(KbLinePanelLeftClose);
export const PanelLeftOpenIcon = wrapLine(KbLinePanelLeftOpen);
export const PanelRightCloseIcon = wrapLine(KbLinePanelRightClose);
export const PanelRightOpenIcon = wrapLine(KbLinePanelRightOpen);
export const PenToolIcon = wrapLayered(KbPenTool);
export const PencilLineIcon = wrapLayered(KbPencil);
export const PlusIcon = wrapLine(KbLinePlus, 'none');
export const PresentationIcon = wrapLayered(KbPresentation);
export const RotateCcwIcon = wrapLine(KbLineRotateCcw);
export const RotateCwIcon = wrapLine(KbLineRotateCw);
export const SaveIcon = wrapLayered(KbSave);
export const SearchIcon = wrapLayered(KbSearch);
export const SendIcon = wrapLayered(KbSend);
export const SparklesIcon = wrapLayered(KbSparkles);
export const SunIcon = wrapLayered(KbSun);
export const TrashIcon = wrapLayered(KbTrash);
export const TriangleAlertIcon = wrapLayered(KbTriangleAlert);
export const WrenchIcon = wrapLayered(KbWrench);
export const XIcon = wrapLine(KbLineX, 'none');

export function InspectElementIcon({ size = 15, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M3 5.5V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v4.5M3 10.5V12a1 1 0 0 0 1 1h2.5"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
      <path
        d="M8.4 8.2L13.6 10.3L11.2 11.2L10.3 13.6L8.4 8.2Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}
