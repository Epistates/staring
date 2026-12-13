import { FolderGit2, Star } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ModeId } from "./types";

export interface ModeDefinition {
  id: ModeId;
  label: string;
  icon: LucideIcon;
  description: string;
}

export const MODES: ModeDefinition[] = [
  {
    id: "library",
    label: "Library",
    icon: FolderGit2,
    description: "Explore a folder full of local repositories",
  },
  {
    id: "stars",
    label: "Starred",
    icon: Star,
    description: "Browse your GitHub starred repositories",
  },
];
