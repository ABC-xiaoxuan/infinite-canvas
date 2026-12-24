import { useTranslation } from "react-i18next";

import { AppConfigPanel } from "@/components/layout/app-config-modal";

export default function ConfigPage() {
    const { t } = useTranslation();

    return (
        <main className="thin-scrollbar h-full overflow-y-auto bg-background text-foreground">
            <div className="mx-auto max-w-6xl px-6 py-8">
                <div className="mb-6 border-b border-border pb-5">
                    <h1 className="text-2xl font-semibold tracking-tight text-foreground">{t("config.title")}</h1>
                    <p className="mt-1.5 text-sm text-muted-foreground">{t("config.description")}</p>
                </div>
                <AppConfigPanel />
            </div>
        </main>
    );
}
