/**
 * Builds Astryx `<TreeList>` hierarchies for Specs and Engineering units.
 *
 * Design rules:
 *  - Single-document units (only README.md and no child artifacts) render directly
 *    as clean leaf rows — no redundant wrapper folder.
 *  - Multi-document units or specs with attached artifacts render as expandable folders
 *    with real nested subdirectories (`adr/`, etc.) and artifact leaves underneath.
 *  - Clicking a folder row opens its primary README.md; clicking its chevron expands/collapses.
 */
import type { TreeListItemData } from '@astryxdesign/core/TreeList';
import type {
  DocFileItem,
  EngineeringUnitSummary,
  SpecListItem,
} from '../../shared/types.ts';
import { ArtifactTypeIcon, SpecStatusDot } from './UiPrimitives.tsx';
import { FileTextIcon, FolderIcon } from './Icons.tsx';

interface FolderBucket {
  name: string;
  path: string;
  folders: Map<string, FolderBucket>;
  files: DocFileItem[];
}

function buildNestedDocItems(
  prefixId: string,
  docs: DocFileItem[],
  activeDoc: string | undefined,
  forceExpand: boolean,
  onOpenDoc: (relPath: string) => void,
): TreeListItemData[] {
  const root: FolderBucket = { name: '', path: '', folders: new Map(), files: [] };

  for (const doc of docs) {
    const segs = doc.relPath.split('/').filter(Boolean);
    if (segs.length <= 1) {
      root.files.push(doc);
      continue;
    }
    let cur = root;
    for (let i = 0; i < segs.length - 1; i++) {
      const seg = segs[i]!;
      const nextPath = cur.path ? `${cur.path}/${seg}` : seg;
      let child = cur.folders.get(seg);
      if (!child) {
        child = { name: seg, path: nextPath, folders: new Map(), files: [] };
        cur.folders.set(seg, child);
      }
      cur = child;
    }
    cur.files.push(doc);
  }

  const convert = (bucket: FolderBucket): TreeListItemData[] => {
    const out: TreeListItemData[] = [];

    // Files first (README.md is already sorted first by backend)
    for (const file of bucket.files) {
      const fileLabel = file.relPath === 'README.md' ? 'README.md' : file.title;
      out.push({
        id: `${prefixId}:doc:${file.relPath}`,
        label: (
          <span className="block truncate text-[13px]" title={`${file.title} (${file.relPath})`}>
            {fileLabel}
          </span>
        ),
        startContent: <FileTextIcon size={14} />,
        isSelected: activeDoc === file.relPath,
        onClick: () => onOpenDoc(file.relPath),
      });
    }

    // Nested subdirectories
    const sortedFolders = [...bucket.folders.values()].sort((a, b) => a.name.localeCompare(b.name));
    for (const folder of sortedFolders) {
      const children = convert(folder);
      const containsActive = Boolean(activeDoc && activeDoc.startsWith(`${folder.path}/`));
      out.push({
        id: `${prefixId}:dir:${folder.path}`,
        label: (
          <span className="block truncate font-mono text-[12.5px]" title={folder.path}>
            {folder.name}
          </span>
        ),
        startContent: <FolderIcon size={14} />,
        isExpanded: forceExpand || containsActive,
        children,
      });
    }

    return out;
  };

  return convert(root);
}

export function buildEngineeringTreeItems(params: {
  units: EngineeringUnitSummary[];
  activeUnit?: string;
  activeDoc?: string;
  forceExpand: boolean;
  onSelect: (unit: string, docRel?: string) => void;
}): TreeListItemData[] {
  const { units, activeUnit, activeDoc, forceExpand, onSelect } = params;

  return units.map((u) => {
    const isUnitActive = u.unit === activeUnit;
    const primaryDoc = u.docs[0]?.relPath ?? 'README.md';

    // Single-document unit → direct leaf node
    if (u.docs.length <= 1) {
      return {
        id: `eng:${u.unit}`,
        label: (
          <span className="block truncate text-[13px]" title={`${u.title} (${u.unit})`}>
            {u.title}
          </span>
        ),
        startContent: <FileTextIcon size={14} />,
        isSelected: isUnitActive,
        onClick: () => onSelect(u.unit),
      };
    }

    // Multi-document unit → folder node with nested files & subdirectories
    const children = buildNestedDocItems(
      `eng:${u.unit}`,
      u.docs,
      isUnitActive ? activeDoc ?? primaryDoc : undefined,
      forceExpand,
      (relPath) => onSelect(u.unit, relPath),
    );

    return {
      id: `eng:${u.unit}`,
      label: (
        <span className="block truncate text-[13px]" title={`${u.title} (${u.unit})`}>
          {u.title}
        </span>
      ),
      startContent: <FolderIcon size={14} />,
      endContent: (
        <span className="text-[11px] leading-none text-[var(--color-text-secondary)] bw-tabular">
          {u.docs.length}
        </span>
      ),
      isSelected: isUnitActive && (!activeDoc || activeDoc === primaryDoc),
      isExpanded: forceExpand || isUnitActive,
      onClick: () => onSelect(u.unit),
      children,
    };
  });
}

export function buildSpecsTreeItems(params: {
  specs: SpecListItem[];
  activeSpec?: string;
  activeDoc?: string;
  forceExpand: boolean;
  onSelectSpec: (specName: string, docRel?: string) => void;
  onSelectArtifact: (specName: string, slug: string) => void;
}): TreeListItemData[] {
  const { specs, activeSpec, activeDoc, forceExpand, onSelectSpec, onSelectArtifact } = params;

  return specs.map((s) => {
    const isSpecActive = s.name === activeSpec;
    const hasExtraDocs = s.docs.length > 1;
    const hasArtifacts = s.artifacts.length > 0;
    const statusDot = s.frontmatter.status !== 'unknown' ? (
      <SpecStatusDot status={s.frontmatter.status} />
    ) : undefined;

    // Single README.md and no spec artifacts → clean leaf row
    if (!hasExtraDocs && !hasArtifacts) {
      return {
        id: `spec:${s.name}`,
        label: (
          <span className="block truncate text-[13px]" title={`${s.frontmatter.title} (${s.name})`}>
            {s.frontmatter.title}
          </span>
        ),
        startContent: <FileTextIcon size={14} />,
        endContent: statusDot,
        isSelected: isSpecActive,
        onClick: () => onSelectSpec(s.name),
      };
    }

    const children: TreeListItemData[] = [];

    if (hasExtraDocs) {
      children.push(
        ...buildNestedDocItems(
          `spec:${s.name}`,
          s.docs,
          isSpecActive ? activeDoc ?? 'README.md' : undefined,
          forceExpand,
          (relPath) => onSelectSpec(s.name, relPath),
        ),
      );
    }

    for (const art of s.artifacts) {
      children.push({
        id: `spec:${s.name}:art:${art.slug}`,
        label: (
          <span className="block truncate text-[12.5px]" title={`${art.title} (${art.type})`}>
            {art.title}
          </span>
        ),
        startContent: <ArtifactTypeIcon type={art.type} size={14} />,
        onClick: () => onSelectArtifact(s.name, art.slug),
      });
    }

    return {
      id: `spec:${s.name}`,
      label: (
        <span className="block truncate text-[13px]" title={`${s.frontmatter.title} (${s.name})`}>
          {s.frontmatter.title}
        </span>
      ),
      startContent: <FolderIcon size={14} />,
      endContent: statusDot,
      isSelected: isSpecActive && (!activeDoc || activeDoc === 'README.md'),
      isExpanded: forceExpand || isSpecActive,
      onClick: () => onSelectSpec(s.name),
      children,
    };
  });
}
