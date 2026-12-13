import {
  Bell,
  Calendar,
  CalendarClock,
  ClipboardCheck,
  FileCheck,
  Flag,
  ListChecks,
  Mail,
  MessageSquare,
  Phone,
} from "lucide-react";

const icons = {
  "list-checks": ListChecks,
  mail: Mail,
  phone: Phone,
  calendar: Calendar,
  "calendar-clock": CalendarClock,
  "file-check": FileCheck,
  "message-square": MessageSquare,
  "clipboard-check": ClipboardCheck,
  bell: Bell,
  flag: Flag,
};
export const activityIconChoices = Object.keys(icons).map((value) => ({
  value,
  label: value.replaceAll("-", " "),
}));
export function ActivityIcon({
  icon,
  className = "size-4",
}: {
  icon: string;
  className?: string;
}) {
  const Icon = Object.hasOwn(icons, icon)
    ? icons[icon as keyof typeof icons]
    : ListChecks;
  return <Icon aria-hidden="true" className={className} />;
}
export function DueDate({ date, today }: { date: string; today: string }) {
  const caption =
    date < today ? "Overdue" : date === today ? "Today" : "Upcoming";
  return (
    <time
      dateTime={date}
      className={
        date < today
          ? "text-destructive"
          : date === today
            ? "text-amber-700 dark:text-amber-300"
            : "text-muted-foreground"
      }
    >
      {caption}
      {date !== today &&
        " · " +
          new Date(date + "T00:00:00Z").toLocaleDateString(undefined, {
            day: "numeric",
            month: "short",
            timeZone: "UTC",
          })}
    </time>
  );
}
