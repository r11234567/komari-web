import { Suspense, useEffect, useState } from "react";
import { Link, Outlet } from "react-router-dom";

import AdminPanelBar from "../../components/admin/AdminPanelBar";
import { AdminRouteFallback } from "@/components/admin/AdminLoading";
import { AdminNavigationProvider, useAdminNavigation } from "@/contexts/AdminNavigationContext";
import { NodeDetailsProvider } from "@/contexts/NodeDetailsContext";
import RequireAdminSession from "@/components/RequireAdminSession";
import { updateSettingsWithToast, useSettings } from "@/lib/api";
import { Button, Callout, Dialog } from "@radix-ui/themes";
import { getEula } from "@/utils/eula";
import { normalizeLanguage, readStoredLanguage } from "@/utils/language";
import { useTranslation } from "react-i18next";

function PluginReviewNotice() {
  const { t } = useTranslation();
  const { refreshVersion } = useAdminNavigation();
  const [plugins, setPlugins] = useState<string[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/admin/plugin-review/pending", { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) return;
        const result = await response.json() as { plugins?: unknown };
        if (!controller.signal.aborted && Array.isArray(result.plugins)) {
          setPlugins(result.plugins.filter((name): name is string => typeof name === "string"));
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [refreshVersion]);
  if (!plugins.length) return null;
  return <Callout.Root color="orange" role="status" m="3">
    <Callout.Text>
      {t("plugin.upgrade_review_required", "These plugins were stopped during the upgrade and need a new approval: {{plugins}}", { plugins: plugins.join(", ") })}
      {" "}<Link to="/admin/plugins">{t("plugin.title", "Plugins")}</Link>
    </Callout.Text>
  </Callout.Root>;
}

const AdminContent = () => {
  const { t, i18n } = useTranslation();
  const { settings, loading } = useSettings();
  const lang = readStoredLanguage() || "en";
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (loading) {
      setOpen(false);
    }
    else if (
      settings &&
      !settings.eula_accepted &&
      normalizeLanguage(lang).startsWith("zh")
    ) {
      setOpen(true);
    }
  }, [loading, settings, lang]);
  return (
    <>
      <Dialog.Root open={open}>
        <Dialog.Content className="km-admin-eula-dialog" aria-describedby={undefined}>
          <Dialog.Title>{t("eula.title")}</Dialog.Title>
          <div className="km-admin-eula-content flex flex-col gap-2">
            <div className="max-h-[70vh] overflow-y-auto space-y-4">
              <pre className="text-wrap">{getEula(i18n.language)}</pre>
            </div>
            <div className="flex flex-row gap-2 justify-end items-center">
              <Button
                variant="soft"
                color="red"
                onClick={() => window.close()}
              >
                {t("eula.reject")}
              </Button>
              <Button
                variant="solid"
                onClick={() => {
                  setOpen(false);
                  updateSettingsWithToast(
                    { eula_accepted: true },
                    (key) => key
                  );
                }}
              >
                {t("eula.accept")}
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Root>
      <NodeDetailsProvider>
        <AdminNavigationProvider>
          <AdminPanelBar
            content={
              <>
                <PluginReviewNotice />
                <Suspense fallback={<AdminRouteFallback />}>
                  <Outlet />
                </Suspense>
              </>
            }
          />
        </AdminNavigationProvider>
      </NodeDetailsProvider>
    </>
  );
};

const AdminLayout = () => (
  <RequireAdminSession><AdminContent /></RequireAdminSession>
);

export default AdminLayout;
