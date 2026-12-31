import { useTranslation } from "react-i18next";

export function AccountLoadError({ error, retry }: { error: Error; retry: () => void }) {
  const { t } = useTranslation();
  const network = error instanceof TypeError || error.name === "TimeoutError";
  return (
    <main className="grid min-h-screen place-content-center gap-4 p-6 text-center">
      <p role="alert">{t(network ? "snapshot.network" : "snapshot.unavailable")}</p>
      <button type="button" className="rounded-md border px-4 py-2" onClick={retry}>
        {t("common.retry")}
      </button>
    </main>
  );
}
