import { Badge, Button, Dialog, Flex, Switch, Text, TextField } from "@radix-ui/themes";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { SettingCard } from "@/components/admin/SettingCard";
import SensitiveActionDialog, { type SensitiveAction } from "@/components/SensitiveActionDialog";
import { type DashboardIsolationSettings, reloadGlobalSettings, updateSettingsWithToast, useSettings } from "@/lib/api";
import { isSplitPanelMode } from "@/utils/themeConfiguration";

const emptyIsolation: DashboardIsolationSettings = {
  panel_listen: "",
  panel_origin: "",
  public_origin: "",
};

export default function DashboardIsolationSetting() {
  const { t } = useTranslation();
  const { settings, loading } = useSettings();
  const [draft, setDraft] = useState<DashboardIsolationSettings>();
  const [enabled, setEnabled] = useState(false);
  const [verification, setVerification] = useState<SensitiveAction | null>(null);

  const split = isSplitPanelMode(settings);
  const available = typeof settings.dashboard_isolation_locked === "boolean";
  const locked = settings.dashboard_isolation_locked === true;
  const saved = settings.dashboard_isolation ?? emptyIsolation;
  const pending = !locked && ((!!saved.panel_listen !== split) || (
    split && !!saved.panel_listen && (
      saved.panel_listen !== settings.dashboard_panel_listen ||
      (!settings.dashboard_panel_origin_locked && saved.panel_origin !== settings.panel_origin) ||
      (!settings.dashboard_public_origin_locked && saved.public_origin !== settings.public_origin)
    )
  ));
  const title = t("theme.isolation.title");

  function configure() {
    setEnabled(pending ? Boolean(saved.panel_listen) : true);
    setDraft({
      panel_listen: saved.panel_listen || settings.dashboard_panel_listen || "127.0.0.1:25775",
      panel_origin: settings.dashboard_panel_origin_locked
        ? settings.panel_origin ?? ""
        : saved.panel_origin || settings.panel_origin || window.location.origin,
      public_origin: settings.dashboard_public_origin_locked
        ? settings.public_origin ?? ""
        : saved.public_origin || settings.public_origin || "",
    });
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const value = enabled ? {
      panel_listen: draft.panel_listen.trim(),
      panel_origin: draft.panel_origin.trim(),
      public_origin: draft.public_origin.trim(),
    } : emptyIsolation;

    setVerification({
      action: "settings:edit",
      targets: ["dashboard_isolation", value.panel_listen, value.panel_origin, value.public_origin],
      title,
      execute: async (token, signal) => {
        await updateSettingsWithToast({ dashboard_isolation: value }, t, { token, signal });
        if (!signal.aborted) {
          setDraft(undefined);
          void reloadGlobalSettings(true).catch(() => {});
        }
      },
    });
  }

  if (!available && !loading) return null;

  return (
    <SettingCard title={title} description={t("theme.isolation.description")}>
      <div className="w-full min-w-0 space-y-3 pt-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge color={split ? "green" : "gray"}>
            {t(split ? "theme.isolation.active" : "theme.isolation.combined")}
          </Badge>
          {pending && <Badge color="amber">{t("theme.isolation.restart_required")}</Badge>}
          {locked ? (
            <Text size="2" color="gray">{t("theme.isolation.startup_managed")}</Text>
          ) : (
            <Button type="button" variant="soft" disabled={loading || !available || !!verification} onClick={configure}>
              {t(split || pending ? "theme.isolation.configure" : "theme.isolation.enable")}
            </Button>
          )}
        </div>
        {split && (
          <dl className="grid max-w-3xl gap-2 text-sm sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-muted-foreground">{t("theme.isolation.public_origin")}</dt>
              <dd className="wrap-anywhere">{settings.public_origin}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted-foreground">{t("theme.isolation.panel_origin")}</dt>
              <dd className="wrap-anywhere">{settings.panel_origin}</dd>
              <dd className="wrap-anywhere text-muted-foreground">{settings.dashboard_panel_listen}</dd>
            </div>
          </dl>
        )}
      </div>
      <Dialog.Root open={draft !== undefined && !verification} onOpenChange={(open) => { if (!open) setDraft(undefined); }}>
        <Dialog.Content maxWidth="560px">
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Description>{t("theme.isolation.proxy_help")}</Dialog.Description>
          {draft && (
            <form className="mt-4 space-y-4" onSubmit={save}>
              <Flex asChild align="center" gap="2">
                <label>
                  <Switch checked={enabled} onCheckedChange={setEnabled} />
                  <Text size="2">{t("theme.isolation.enable")}</Text>
                </label>
              </Flex>
              {enabled ? (
                <div className="space-y-3">
                  <Text as="p" size="2" color="gray" className="wrap-anywhere">
                    {t("theme.isolation.public_listener", { address: settings.dashboard_public_listen })}
                  </Text>
                  <label className="block space-y-1">
                    <Text as="span" size="2">{t("theme.isolation.public_origin")}</Text>
                    <TextField.Root type="url" required maxLength={512} value={draft.public_origin} disabled={settings.dashboard_public_origin_locked}
                      placeholder="https://status.example.com" onChange={(event) => setDraft({ ...draft, public_origin: event.target.value })} />
                  </label>
                  <label className="block space-y-1">
                    <Text as="span" size="2">{t("theme.isolation.panel_origin")}</Text>
                    <TextField.Root type="url" required maxLength={512} value={draft.panel_origin} disabled={settings.dashboard_panel_origin_locked}
                      placeholder="https://panel.example.com" onChange={(event) => setDraft({ ...draft, panel_origin: event.target.value })} />
                  </label>
                  <label className="block space-y-1">
                    <Text as="span" size="2">{t("theme.isolation.panel_listener")}</Text>
                    <TextField.Root required maxLength={512} value={draft.panel_listen} placeholder="127.0.0.1:25775"
                      onChange={(event) => setDraft({ ...draft, panel_listen: event.target.value })} />
                  </label>
                </div>
              ) : split && (
                <Text as="p" size="2" color="gray">{t("theme.isolation.disable_help")}</Text>
              )}
              <Flex justify="end" gap="2" wrap="wrap">
                <Dialog.Close><Button type="button" variant="soft">{t("common.cancel")}</Button></Dialog.Close>
                <Button type="submit">{t("common.save")}</Button>
              </Flex>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Root>
      <SensitiveActionDialog request={verification} onClose={() => setVerification(null)} />
    </SettingCard>
  );
}
