import { useTranslation } from "react-i18next";
import { Button, Callout, Code, Flex, TextField } from "@radix-ui/themes";
import {
  updateSettingsWithToast,
  useSettings,
} from "@/lib/api";
import {
  SettingCardButton,
  SettingCardCollapse,
  SettingCardLabel,
  SettingCardSelect,
  SettingCardSwitch,
} from "@/components/admin/SettingCard";
import React from "react";
import { toast } from "sonner";
import { AdminPageLoading } from "@/components/admin/AdminLoading";
import GeneralConnectivitySettings from "./reverse-proxy";

export default function GeneralSettings() {
  const { t } = useTranslation();
  const { settings, loading, error, refetch } = useSettings();
  const [geoipTestIp, setGeoipTestIp] = React.useState("");
  const [geoip_testResult, setGeoipTestResult] = React.useState<string | null>(
    null
  );
  if (loading) {
    return <AdminPageLoading variant="form" />;
  }

  if (error) {
    return (
      <Callout.Root color="red" role="alert" size="1">
        <Callout.Text>
          <Flex align="center" gap="2" wrap="wrap">
            <span>{error}</span>
            <Button size="1" variant="soft" onClick={() => void refetch().catch(() => {})}>
              {t("common.refresh", "Refresh")}
            </Button>
          </Flex>
        </Callout.Text>
      </Callout.Root>
    );
  }

  return (
    <>
      <SettingCardLabel>{t("settings.geoip.title")}</SettingCardLabel>
      <SettingCardSwitch
        title={t("settings.geoip.enable_title")}
        description={t("settings.geoip.enable_description")}
        defaultChecked={settings.geo_ip_enabled}
        onChange={async (checked) => {
          await updateSettingsWithToast({ geo_ip_enabled: checked }, t);
        }}
        className="km-page-admin-settings-general km-setting-card"
      />
      <SettingCardSelect
        title={t("settings.geoip.provider_title")}
        description={t("settings.geoip.provider_description")}
        defaultValue={settings.geo_ip_provider}
        options={[
          { value: "empty", label: t("common.none") },
          { value: "mmdb", label: "MaxMind" },
          { value: "ip-api", label: "ip-api.com" },
          { value: "geojs", label: "geojs.io" },
          { value: "ipinfo", label: "ipinfo.io" },
        ]}
        OnSave={async (value) => {
          await updateSettingsWithToast({ geo_ip_provider: value }, t);
        }}
      />
      <SettingCardButton
        title={t("settings.geoip.update_title")}
        onClick={async () => {
          try {
            const result = await fetch("/api/admin/update/mmdb", {
              method: "POST",
            });
            const data = await result.json().catch(() => null);
            if (result.ok && data?.status === "success") {
              toast.success(t("settings.geoip.update_success"));
            } else {
              toast.error(
                data?.message || (result.ok ? t("settings.geoip.update_error") : `HTTP ${result.status}`)
              );
            }
          } catch (err) {
            toast.error(
              err instanceof Error ? err.message : t("settings.geoip.update_error")
            );
          }
        }}
        className="km-setting-card"
      >
        {t("common.update")}
      </SettingCardButton>
      <SettingCardCollapse
        title={t("settings.geoip.test_title")}
        description={t("settings.geoip.test_description")}
      >
        <Flex className="w-full gap-2" direction="column">
          <TextField.Root
            value={geoipTestIp}
            onChange={(e) => setGeoipTestIp(e.target.value)}
            placeholder="1.1.1.1 or 2606:4700:4700::1111"
          />
          <div>
            <Button
              variant="solid"
              onClick={async () => {
                try {
                  const result = await fetch(
                    `/api/admin/test/geoip?ip=${encodeURIComponent(geoipTestIp.trim())}`
                  );
                  const data = await result.json().catch(() => null);
                  if (!result.ok || data?.status === "error") {
                    setGeoipTestResult(null);
                    toast.error(data?.message || `HTTP ${result.status}`);
                    return;
                  }
                  setGeoipTestResult(
                    data?.data !== undefined
                      ? JSON.stringify(data.data, null, 2)
                      : t("common.no_results")
                  );
                } catch (err) {
                  setGeoipTestResult(null);
                  toast.error(err instanceof Error ? err.message : t("common.error"));
                }
              }}
            >
              {t("settings.geoip.test_button")}
            </Button>
          </div>{" "}
          <Flex className="w-full">
            {geoip_testResult && (
              <Code
                className="w-full whitespace-pre-wrap text-sm p-3 rounded-md overflow-auto max-h-96"
                style={{ display: "block" }}
              >
                {geoip_testResult}
              </Code>
            )}
          </Flex>
        </Flex>
      </SettingCardCollapse>
      <GeneralConnectivitySettings />
    </>
  );
}
