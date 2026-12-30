"use client";

import {
  BarChart3,
  BookOpen,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  CalendarRange,
  ClipboardCheck,
  Coins,
  ConciergeBell,
  Crown,
  Eye,
  FileQuestion,
  Gauge,
  KeyRound,
  GraduationCap,
  HandCoins,
  LayoutDashboard,
  Library,
  Megaphone,
  NotebookText,
  PhoneCall,
  ReceiptText,
  ScrollText,
  Settings,
  ShieldCheck,
  Undo2,
  UserCog,
  UserRound,
  Users,
  UsersRound,
  Wallet,
} from "lucide-react";
import type { ComponentType } from "react";
import type { ShellIconName } from "@/components/shell/nav";

const ICONS: Record<ShellIconName, ComponentType<{ className?: string; "aria-hidden"?: boolean }>> = {
  dashboard: LayoutDashboard,
  reception: ConciergeBell,
  sessions: CalendarDays,
  classes: BookOpen,
  students: Users,
  followUp: PhoneCall,
  teachers: GraduationCap,
  analytics: BarChart3,
  expenses: Wallet,
  approvals: ClipboardCheck,
  settings: Settings,
  schedule: CalendarDays,
  calendar: CalendarRange,
  discover: BookOpen,
  centers: Building2,
  platform: ShieldCheck,
  catalog: Library,
  refunds: Undo2,
  settlements: HandCoins,
  audit: ScrollText,
  profile: UserRound,
  assessments: FileQuestion,
  assistants: UserCog,
  workspaces: BriefcaseBusiness,
  earnings: Coins,
  workbooks: NotebookText,
  codes: KeyRound,
  users: UsersRound,
  owners: Crown,
  watch: Eye,
  billing: ReceiptText,
  announcements: Megaphone,
  limits: Gauge,
};

export function ShellIcon({
  name,
  className,
}: {
  name: ShellIconName;
  className?: string;
}) {
  const Icon = ICONS[name] ?? UserRound;
  // Always beside its label — decorative to assistive technology.
  return <Icon className={className} aria-hidden />;
}
