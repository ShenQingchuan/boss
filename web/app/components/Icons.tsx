/**
 * Centralized icon exports backed by Kubai Icons (`kubai-icons-react`).
 * Semantic/object/nav icons use the signature Cobalt Blue + White layered root
 * package, while direct directional arrows, chevrons, and bare micro-glyphs
 * (`Arrow*`, `Chevron*`, `ExternalLink`, `Download`, `Rotate*`, `Check`, `Plus`, `X`)
 * use `kubai-icons-react/line` so they stay crisp and circle-free with hover animations.
 */
import type { KubaiIconComponent, KubaiIconProps } from 'kubai-icons-react';
import {
  Archive as KbArchive,
  CircleAlert as KbCircleAlert,
  CircleCheck as KbCircleCheck,
  CirclePlus as KbCirclePlus,
  Eye as KbEye,
  EyeOff as KbEyeOff,
  FileCode as KbFileCode,
  FileText as KbFileText,
  Folder as KbFolder,
  FolderOpen as KbFolderOpen,
  FolderPlus as KbFolderPlus,
  GitBranch as KbGitBranch,
  HardDrive as KbHardDrive,
  Home as KbHome,
  Kanban as KbKanban,
  Languages as KbLanguages,
  Laptop as KbLaptop,
  Layers as KbLayers,
  LayoutDashboard as KbLayoutDashboard,
  MessageSquare as KbMessageSquare,
  Monitor as KbMonitor,
  Moon as KbMoon,
  Palette as KbPalette,
  PenTool as KbPenTool,
  Pencil as KbPencil,
  Presentation as KbPresentation,
  Save as KbSave,
  Search as KbSearch,
  Send as KbSend,
  Sparkles as KbSparkles,
  Sun as KbSun,
  Trash as KbTrash,
  TriangleAlert as KbTriangleAlert,
  Wrench as KbWrench,
} from 'kubai-icons-react';
import {
  ArrowLeft as KbLineArrowLeft,
  ArrowUp as KbLineArrowUp,
  ArrowUpRight as KbLineArrowUpRight,
  Check as KbLineCheck,
  ChevronDown as KbLineChevronDown,
  ChevronRight as KbLineChevronRight,
  Download as KbLineDownload,
  ExternalLink as KbLineExternalLink,
  LayoutGrid as KbLineLayoutGrid,
  List as KbLineList,
  PanelLeftClose as KbLinePanelLeftClose,
  PanelLeftOpen as KbLinePanelLeftOpen,
  PanelRightClose as KbLinePanelRightClose,
  PanelRightOpen as KbLinePanelRightOpen,
  Plus as KbLinePlus,
  RotateCcw as KbLineRotateCcw,
  RotateCw as KbLineRotateCw,
  X as KbLineX,
} from 'kubai-icons-react/line';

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
