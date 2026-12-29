import { Home } from "lucide-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";

export default function NotFound() {
    const { t } = useTranslation();
    return (
        <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
            <main className="flex h-full min-h-0 items-center justify-center overflow-y-auto bg-background px-6 py-10">
                <section className="w-full max-w-md rounded-3xl border border-border bg-card p-10 text-center shadow-lg">
                    <div className="mx-auto mb-6 flex size-16 items-center justify-center rounded-2xl border border-border bg-secondary text-2xl font-semibold text-foreground">
                        404
                    </div>
                    <h1 className="text-2xl font-semibold tracking-tight text-foreground">{t("notFound.title")}</h1>
                    <p className="mt-3 text-sm leading-6 text-muted-foreground">{t("notFound.description")}</p>
                    <div className="mt-8 flex flex-wrap justify-center gap-3">
                        <Link
                            to="/"
                            className="inline-flex h-10 items-center gap-2 rounded-full !bg-foreground px-5 text-sm font-semibold !text-background transition hover:opacity-85"
                        >
                            <Home className="size-4" />
                            {t("notFound.home")}
                        </Link>
                    </div>
                </section>
            </main>
        </div>
    );
}
