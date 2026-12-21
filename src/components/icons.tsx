import type { ReactNode } from "react";

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const ChevronIcon = () => (
  <Icon>
    <path d="M6 4l4 4-4 4" />
  </Icon>
);

export const FileIcon = () => (
  <Icon>
    <path d="M4 2h5l3 3v9H4z" />
    <path d="M9 2v3h3" />
  </Icon>
);

export const FolderIcon = () => (
  <Icon>
    <path d="M2 4.5h4l1.5 1.5H14v7H2z" />
  </Icon>
);

export const NewFileIcon = () => (
  <Icon>
    <path d="M9 2H4v12h8V8" />
    <path d="M12 2v4M10 4h4" />
  </Icon>
);

export const NewFolderIcon = () => (
  <Icon>
    <path d="M14 8v5H2V4.5h4L7.5 6H10" />
    <path d="M13 2v4M11 4h4" />
  </Icon>
);

export const RenameIcon = () => (
  <Icon>
    <path d="M3 13l.5-2.5L11 3l2 2-7.5 7.5z" />
  </Icon>
);

export const TrashIcon = () => (
  <Icon>
    <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8.5h6l.5-8.5" />
  </Icon>
);

export const SearchIcon = () => (
  <Icon>
    <circle cx="7" cy="7" r="4" />
    <path d="M10 10l3.5 3.5" />
  </Icon>
);

export const MenuIcon = () => (
  <Icon>
    <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
  </Icon>
);

export const RepoIcon = () => (
  <Icon>
    <path d="M4 2h8.5v12H4a1.5 1.5 0 010-3h8.5" />
    <path d="M4 2a1.5 1.5 0 00-1.5 1.5v9" />
  </Icon>
);

export const CloseIcon = () => (
  <Icon>
    <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
  </Icon>
);

export const MoreIcon = () => (
  <Icon>
    <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" strokeWidth="2" />
  </Icon>
);

export const SplitIcon = () => (
  <Icon>
    <rect x="2" y="3" width="12" height="10" rx="1.5" />
    <path d="M8 3v10" />
  </Icon>
);

export const SidebarIcon = () => (
  <Icon>
    <rect x="2" y="3" width="12" height="10" rx="1.5" />
    <path d="M6 3v10" />
  </Icon>
);
