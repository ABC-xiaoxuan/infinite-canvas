import { useEffect, useState, type ReactNode } from "react";
import { Megaphone, X } from "lucide-react";

import { AppTopNav } from "@/components/layout/app-top-nav";
import { cn } from "@/lib/utils";
import { useUserStore } from "@/stores/use-user-store";

const DISMISSED_KEY = "infinite-canvas:dismissed_announcement_v1";

export default function UserLayout({ children }: { children: ReactNode }) {
    const serverStatus = useUserStore((state) => state.serverStatus);
    const fetchServerStatus = useUserStore((state) => state.fetchServerStatus);
    const [dismissedText, setDismissedText] = useState<string>(() => {
        try {
            return window.localStorage.getItem(DISMISSED_KEY) || "";
        } catch {
            return "";
        }
    });

    useEffect(() => {
        if (!serverStatus) {
            void fetchServerStatus().catch(() => undefined);
        }
    }, [serverStatus, fetchServerStatus]);

    const announcement = serverStatus?.announcement;
    const showAnnouncement = Boolean(announcement?.enabled && announcement.text && announcement.text !== dismissedText);

    const dismissAnnouncement = () => {
        if (!announcement?.text) return;
        setDismissedText(announcement.text);
        try {
            window.localStorage.setItem(DISMISSED_KEY, announcement.text);
        } catch {
            // Ignore storage errors.
        }
    };

    return (
        <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground md:flex-row">
            <AppTopNav />
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                {showAnnouncement && announcement ? (
                    <div
                        className={cn(
                            "flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2 text-xs",
                            announcement.tone === "warning"
                                ? "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                : "border-border bg-secondary/75 text-foreground",
                        )}
                    >
                        <div className="flex min-w-0 items-center gap-2">
                            <Megaphone className="size-3.5 shrink-0" />
                            <span className="truncate">{announcement.text}</span>
                        </div>
                        <button
                            type="button"
                            onClick={dismissAnnouncement}
                            aria-label="关闭公告"
                            className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md opacity-70 transition hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
                        >
                            <X className="size-3.5" />
                        </button>
                    </div>
                ) : null}
                <div className="min-h-0 min-w-0 flex-1 overflow-hidden">{children}</div>
            </div>
        </div>
    );
}
