import { useTranslation } from "react-i18next";
import DashboardIsolationSetting from "@/components/admin/DashboardIsolationSetting";
import ThemeOriginNotice from "@/components/admin/ThemeOriginNotice";
import { SettingCard } from "@/components/admin/SettingCard";
import SensitiveActionDialog from "@/components/SensitiveActionDialog";
import { useSensitiveSetting } from "@/hooks/useSensitiveSetting";
import {
  Text,
  Card,
  Button,
  Grid,
  Box,
  Flex,
  Dialog,
  Badge,
  TextField,
  Callout,
  Separator,
  Switch,
} from "@radix-ui/themes";
import { useState, useEffect, useRef } from "react";
import {
  Upload,
  Settings,
  Image as ImageIcon,
  RefreshCw,
  SquareArrowOutUpRight,
  Download,
  Search,
  AlertTriangle,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { useAdminNavigation } from "@/contexts/AdminNavigationContext";
import { usePublicInfo } from "@/contexts/PublicInfoContext";
import { AdminPageLoading } from "@/components/admin/AdminLoading";
import { useSettings, updateSettingsWithToast } from "@/lib/api";
import UploadDialog from "@/components/UploadDialog";
import { createChunkUploadTask, type ChunkUploadTask } from "@/lib/chunkUpload";
import {
  adminThemeManifestPath,
  adminThemePreviewPath,
  getThemeConfigurationType,
  isSplitPanelMode,
  normalizeThemeManifest,
  resolveActiveThemeShort,
  THEME_CONFIGURATION_MANAGED,
} from "@/utils/themeConfiguration";

function SharedThemeSetting() {
  const { settings, loading } = useSettings();
  const action = useSensitiveSetting();
  const label = "允许第三方主题与管理台同源";
  return (
    <SettingCard title={label} description="启用后，所选第三方主题的脚本可使用管理台来源的浏览器权限。仅对可信主题开启。">
      <SettingCard.Action>
        <Switch
          aria-label={label}
          checked={settings.shared_origin_themes_enabled === true}
          disabled={loading || !!action.request}
          onCheckedChange={(value) => action.save("shared_origin_themes_enabled", value, label)}
        />
      </SettingCard.Action>
      <SensitiveActionDialog request={action.request} onClose={action.close} />
    </SettingCard>
  );
}

interface Theme {
  id: string;
  name: string;
  short: string;
  description: string;
  author: string;
  version: string;
  preview?: string;
  url?: string;
  active: boolean;
  createdAt: string;
  configuration?: any;
}

const ThemePage = () => {
  const { t } = useTranslation();
  const [themes, setThemes] = useState<Theme[]>([]);
  const [themesLoading, setThemesLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const uploadTaskRef = useRef<ChunkUploadTask | null>(null);
  useEffect(() => () => uploadTaskRef.current?.cancel(), []);
  const [settingTheme, setSettingTheme] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploadDialogOpen, setUploadDialogOpen] = useState(false);
  const [selectedTheme, setSelectedTheme] = useState<Theme | null>(null);
  const [previewDialogOpen, setPreviewDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [themeToDelete, setThemeToDelete] = useState<Theme | null>(null);
  const [deletingTheme, setDeletingTheme] = useState(false);
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false);
  const [themeToUpdate, setThemeToUpdate] = useState<Theme | null>(null);
  const [updating, setUpdating] = useState(false);
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [importUrl, setImportUrl] = useState("");
  const [importPreviewUrl, setImportPreviewUrl] = useState("");
  const [importChecking, setImportChecking] = useState(false);
  const [importInstalling, setImportInstalling] = useState(false);
  const [importPreview, setImportPreview] = useState<{
    theme: Omit<Theme, "id" | "active" | "createdAt">;
    exists: boolean;
  } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [sharedOriginConfirm, setSharedOriginConfirm] = useState<string | null>(null);
  const [sharedOriginAction, setSharedOriginAction] = useState<{
    action: string;
    targets: string[];
    title: string;
    execute: (token: string, signal: AbortSignal) => Promise<void>;
  } | null>(null);
  const {
    settings,
    loading: settingsLoading,
    refetch: refetchSettings,
  } = useSettings();
  const currentTheme = resolveActiveThemeShort(settings?.theme, settings);
  const navigate = useNavigate();
  const { publicInfo, refresh: refreshPublicInfo } = usePublicInfo();
  const { refreshNavigation } = useAdminNavigation();
  const [activeThemeHasConfig, setActiveThemeHasConfig] = useState(false);

  // 当 currentTheme 或 publicInfo.theme 变化时重新检测当前主题是否有配置文件
  useEffect(() => {
    let cancelled = false;
    async function check() {
      const themeShort = currentTheme || publicInfo?.theme;
      if (!themeShort) {
        setActiveThemeHasConfig(false);
        return;
      }
      try {
        // 强制不缓存
        const resp = await fetch(adminThemeManifestPath(themeShort), {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!resp.ok) {
          setActiveThemeHasConfig(false);
          return;
        }
        const data = normalizeThemeManifest(
          await resp.json().catch(() => null),
        );
        if (
          !cancelled &&
          data &&
          data.configuration &&
          getThemeConfigurationType(data.configuration) ===
            THEME_CONFIGURATION_MANAGED &&
          Array.isArray(data.configuration.data) &&
          data.configuration.data.length > 0
        ) {
          setActiveThemeHasConfig(true);
        } else if (!cancelled) {
          setActiveThemeHasConfig(false);
        }
      } catch {
        if (!cancelled) setActiveThemeHasConfig(false);
      }
    }
    check();
    return () => {
      cancelled = true;
    };
  }, [currentTheme, publicInfo?.theme]);

  const loading = themesLoading || settingsLoading;
  // 获取主题列表
  const fetchThemes = async () => {
    try {
      const response = await fetch("/api/admin/theme/list");
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.status === "error") {
        throw new Error(data?.message || `HTTP error! status: ${response.status}`);
      }
      const themeList = data?.data || [];

      // 根据 settings 中的 theme 设置活跃状态
      const updatedThemes = themeList.map((theme: Theme) => ({
        ...theme,
        active: theme.short === currentTheme,
      }));

      setThemes(updatedThemes);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch themes");
    } finally {
      setThemesLoading(false);
    }
  };

  const uploadTheme = async (file: File) => {
    if (uploading) return;
    if (!file.name.toLowerCase().endsWith(".zip")) { toast.error(t("theme.invalid_file_type")); return; }
    setUploading(true); setUploadProgress(0);
    const task = createChunkUploadTask("/api/admin/upload");
    uploadTaskRef.current = task;
    try {
      await task.upload("theme", file, setUploadProgress);
      toast.success(t("theme.upload_success")); setUploadDialogOpen(false);
      await fetchThemes();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) toast.error(t("theme.upload_failed") + ": " + String(error));
    } finally { setUploading(false); setUploadProgress(0); uploadTaskRef.current = null; }
  };
  const cancelUpload = () => uploadTaskRef.current?.cancel();

  // 设置主题
  const activateThemeNow = async (themeShort: string): Promise<boolean> => {
    try {
      setSettingTheme(themeShort);

      // 先调用 API 设置主题
      const response = await fetch(`/api/admin/theme/set?theme=${encodeURIComponent(themeShort)}`, {
        method: "POST",
        credentials: "same-origin",
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.status === "error") {
        throw new Error(data?.message || `HTTP error! status: ${response.status}`);
      }

      // 刷新 settings 以获取最新的主题设置
      await refetchSettings();
      await refreshPublicInfo();
      refreshNavigation();

      // 更新主题列表中的活跃状态
      setThemes((prevThemes) =>
        prevThemes.map((theme) => ({
          ...theme,
          active: theme.short === themeShort,
        })),
      );

      toast.success(t("theme.set_success"));
      return true;
    } catch (err) {
      toast.error(
        t("theme.set_failed") +
          ": " +
          (err instanceof Error ? err.message : "Unknown error"),
      );
      return false;
    } finally {
      setSettingTheme(null);
    }
  };

  const setActiveTheme = (themeShort: string): Promise<boolean> => {
    if (
      themeShort !== "default" &&
      !isSplitPanelMode(settings) &&
      settings?.shared_origin_themes_enabled !== true
    ) {
      setSharedOriginConfirm(themeShort);
      return Promise.resolve(false);
    }
    return activateThemeNow(themeShort);
  };

  const confirmSharedOriginTheme = () => {
    const themeShort = sharedOriginConfirm;
    if (!themeShort) return;
    setSharedOriginConfirm(null);
    setSharedOriginAction({
      action: "settings:edit",
      targets: ["shared_origin_themes_enabled", "bool:true"],
      title: t("theme.shared_origin_enable_title", "允许第三方主题与管理台同源并切换"),
      execute: async (token, signal) => {
        await updateSettingsWithToast({ shared_origin_themes_enabled: true }, t, { token, signal });
        if (!signal.aborted) {
          const activated = await activateThemeNow(themeShort);
          if (!activated) {
            throw new Error(t("theme.set_failed"));
          }
        }
      },
    });
  };

  // 更新主题
  const updateTheme = async (themeShort: string): Promise<boolean> => {
    try {
      setUpdating(true);

      const requestBody = { short: themeShort, useOriginalUrl: true };

      const response = await fetch("/api/admin/theme/update", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.status === "error") {
        throw new Error(data?.message || `HTTP ${response.status}`);
      }

      // 重新获取主题列表
      await fetchThemes();
      if (themeShort === currentTheme) {
        await refreshPublicInfo();
        refreshNavigation();
      }

      setUpdateDialogOpen(false);
      setThemeToUpdate(null);
      setPreviewDialogOpen(false);
      toast.success(t("theme.update_success"));
      return true;
    } catch (err) {
      toast.error(
        t("theme.update_failed") +
          ": " +
          (err instanceof Error ? err.message : "Unknown error"),
      );
      return false;
    } finally {
      setUpdating(false);
    }
  };

  // 删除主题
  const deleteTheme = async (themeShort: string): Promise<boolean> => {
    if (deletingTheme) return false;
    setDeletingTheme(true);
    try {
      // 如果删除的是当前活跃主题，先切换到默认主题
      if (themeShort === currentTheme) {
        const switched = await setActiveTheme("default");
        if (!switched) return false;
      }

      const response = await fetch("/api/admin/theme/delete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ short: themeShort }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.status === "error") {
        throw new Error(data?.message || `HTTP ${response.status}`);
      }

      // 重新获取主题列表
      await fetchThemes();

      setDeleteDialogOpen(false);
      setThemeToDelete(null);
      setPreviewDialogOpen(false);
      toast.success(t("theme.delete_success"));
      return true;
    } catch (err) {
      toast.error(
        t("theme.delete_failed") +
          ": " +
          (err instanceof Error ? err.message : "Unknown error"),
      );
      return false;
    } finally {
      setDeletingTheme(false);
    }
  };

  // 预览导入主题
  const previewImportTheme = async () => {
    const trimmedUrl = importUrl.trim();
    if (!trimmedUrl) return;
    setImportChecking(true);
    setImportPreview(null);
    setImportPreviewUrl("");
    setImportError(null);
    try {
      const response = await fetch("/api/admin/theme/import?preview=true", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: trimmedUrl }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.status === "error" || !data?.data) {
        setImportError(data?.message || t("theme.import_failed"));
        return;
      }
      setImportPreview(data.data);
      setImportPreviewUrl(trimmedUrl);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : t("theme.import_failed"),
      );
    } finally {
      setImportChecking(false);
    }
  };

  // 确认导入主题
  const confirmImportTheme = async () => {
    const trimmedUrl = importUrl.trim();
    if (!trimmedUrl || !importPreview || trimmedUrl !== importPreviewUrl) return;
    setImportInstalling(true);
    try {
      const response = await fetch("/api/admin/theme/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: trimmedUrl }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.status === "error") {
        toast.error(data?.message || t("theme.import_failed"));
        return;
      }
      toast.success(data?.message || t("theme.import_success"));
      setImportDialogOpen(false);
      setImportUrl("");
      setImportPreviewUrl("");
      setImportPreview(null);
      setImportError(null);
      await fetchThemes();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t("theme.import_failed"),
      );
    } finally {
      setImportInstalling(false);
    }
  };

  // 同步活跃状态
  useEffect(() => {
    fetchThemes();
  }, [currentTheme]);

  useEffect(() => {
    if (!settingsLoading && themes.length > 0) {
      setThemes((prevThemes) =>
        prevThemes.map((theme) => ({
          ...theme,
          active: theme.short === currentTheme,
        })),
      );
    }
  }, [currentTheme, settingsLoading, themes.length]);

  if (loading) {
    return <AdminPageLoading variant="form" />;
  }

  if (error) {
    return <Text color="red">{error}</Text>;
  }

  return (
    <Box className="km-page-admin-settings-theme p-6 space-y-6">
      <Flex justify="between" align="center" gap="3" wrap="wrap">
        <Text size="6" weight="bold">
          {t("theme.title")}
        </Text>
        <Flex gap="2">
          {activeThemeHasConfig && (
            <Button
              variant="soft"
              className="gap-2"
              onClick={() => navigate("/admin/theme_managed")}
            >
              <Settings size={16} />
              {t("theme.settings_with_name", { name: currentTheme })}
            </Button>
          )}
          <Button onClick={() => setUploadDialogOpen(true)} className="gap-2">
            <Upload size={16} />
            {t("theme.upload")}
          </Button>
          <Button
            variant="soft"
            onClick={() => {
              setImportDialogOpen(true);
              setImportUrl("");
              setImportPreviewUrl("");
              setImportPreview(null);
              setImportError(null);
            }}
            className="gap-2"
          >
            <Download size={16} />
            {t("theme.import")}
          </Button>
        </Flex>
      </Flex>

      <DashboardIsolationSetting />
      <ThemeOriginNotice split={isSplitPanelMode(settings)} shared={settings?.shared_origin_themes_enabled === true} />
      {!isSplitPanelMode(settings) && <SharedThemeSetting />}

      {/* 主题卡片网格 */}
      {themes.length === 0 ? (
        <Box className="text-center py-12">
          <ImageIcon size={64} className="mx-auto text-muted-foreground mb-4" />
          <Text size="4" color="gray" className="mb-2">
            {t("theme.no_themes")}
          </Text>
          <Text size="2" color="gray">
            {t("theme.upload_first_theme")}
          </Text>
        </Box>
      ) : (
        <Grid columns={{ initial: "1", sm: "2", md: "3", lg: "4" }} gap="4">
          {themes.map((theme) => (
            <Card
              key={theme.id}
              className="relative group hover:shadow-lg transition-all duration-200"
            >
              <Box
                onClick={() => {
                  setPreviewDialogOpen(true);
                  setSelectedTheme(theme);
                }}
                className="aspect-video bg-gradient-to-br rounded-t-lg overflow-hidden relative "
              >
                {theme.preview ? (
                  <img
                    src={adminThemePreviewPath(theme.short)}
                    alt={theme.name}
                    className="w-full h-full object-cover"
                    onError={(e) => {
                      e.currentTarget.style.display = "none";
                      e.currentTarget.nextElementSibling?.classList.remove(
                        "hidden",
                      );
                    }}
                  />
                ) : null}
                <Flex
                  align="center"
                  justify="center"
                  className={`w-full h-full ${theme.preview ? "hidden" : ""}`}
                >
                  <ImageIcon size={48} className="text-muted-foreground" />
                </Flex>
                {/* 覆盖层 */}
                <Box className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center">
                  <Flex gap="2">{/* 预留操作位 */}</Flex>
                </Box>

                {/* 活跃状态指示器 */}
                {theme.active && (
                  <Badge
                    color="green"
                    className="absolute top-2 right-2 px-2 py-1 text-xs"
                  >
                    {t("theme.active")}
                  </Badge>
                )}
              </Box>

              <Flex
                onClick={() => {
                  setPreviewDialogOpen(true);
                  setSelectedTheme(theme);
                }}
                direction="column"
                className="p-4 space-y-2"
              >
                <Text weight="bold" size="3">
                  {theme.name}
                </Text>
                <Flex justify="between" align="center">
                  <Text size="1" color="gray">
                    by {theme.author}
                  </Text>
                  <Text size="1" color="gray">
                    v{theme.version}
                  </Text>
                </Flex>
              </Flex>
              <Flex justify="end" align="center">
                {!theme.active && (
                  <Button
                    size="2"
                    variant="soft"
                    onClick={() => void setActiveTheme(theme.short)}
                    disabled={settingTheme !== null}
                  >
                    {settingTheme === theme.short && <Loader2 size={16} className="animate-spin" />}
                    {t("theme.set_active")}
                  </Button>
                )}
              </Flex>
            </Card>
          ))}
        </Grid>
      )}

      {/* 上传对话框 */}
      <UploadDialog
        open={uploadDialogOpen}
        onOpenChange={setUploadDialogOpen}
        title={t("theme.upload")}
        description={t("theme.upload_description")}
        accept=".zip"
        dragDropText={t("theme.drag_drop")}
        clickToBrowseText={t("theme.or_click_to_browse")}
        hintText={t("theme.zip_files_only")}
        uploading={uploading}
        progress={uploadProgress}
        uploadingText={t("theme.uploading")}
        cancelUploadLabel={t("common.cancel")}
        onCancelUpload={cancelUpload}
        onFileSelected={(file) => uploadTheme(file)}
        closeLabel={t("common.cancel")}
      />

      {/* 预览对话框 */}
      <Dialog.Root open={previewDialogOpen} onOpenChange={setPreviewDialogOpen}>
        <Dialog.Content maxWidth="800px">
          <Dialog.Title>{selectedTheme?.name}</Dialog.Title>

          <Box className="space-y-4 mt-4">
            <Box className="aspect-video bg-[var(--km-admin-surface-subtle,var(--gray-2))] rounded-lg overflow-hidden relative">
              {selectedTheme?.preview ? (
                <img
                  src={adminThemePreviewPath(selectedTheme.short)}
                  alt={selectedTheme.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Flex align="center" justify="center" className="w-full h-full">
                  <ImageIcon size={64} className="text-muted-foreground" />
                </Flex>
              )}
            </Box>

            <Flex direction="column">
              <Flex gap="2" justify="start" align="center">
                <Text size="2" weight="bold" color="gray" wrap="nowrap">
                  {t("theme.author")}
                </Text>
                <Text size="3">{selectedTheme?.author}</Text>
              </Flex>
              <Flex gap="2" justify="start" align="center">
                <Text size="2" weight="bold" color="gray" wrap="nowrap">
                  {t("theme.version")}
                </Text>
                <Text size="3">{selectedTheme?.version}</Text>
              </Flex>
              <Flex gap="2" justify="start" align="center">
                <Text size="2" weight="bold" color="gray" wrap="nowrap">
                  {t("common.description")}
                </Text>
                <Text size="3">{selectedTheme?.description}</Text>
              </Flex>
              {selectedTheme?.url && (
                <Flex gap="2" justify="start" align="center">
                  <Text size="2" weight="bold" color="gray" wrap="nowrap">
                    URL
                  </Text>
                  <Text size="1" className="overflow-hidden text-ellipsis">
                    {selectedTheme?.url}
                  </Text>
                  <a
                    href={selectedTheme.url}
                    target="_blank"
                    rel="noreferrer"
                    title={t("theme.theme_url", "Theme URL")}
                    aria-label={t("theme.theme_url", "Theme URL")}
                  >
                    <SquareArrowOutUpRight size={12} />
                  </a>
                </Flex>
              )}
            </Flex>
          </Box>

          <Flex gap="3" mt="4" justify="end">
            <Dialog.Close>
              <Button variant="soft" color="gray">
                {t("common.close")}
              </Button>
            </Dialog.Close>
            {selectedTheme && !selectedTheme.active && (
              <Button
                disabled={settingTheme !== null}
                onClick={async () => {
                  const switched = await setActiveTheme(selectedTheme.short);
                  if (switched) setPreviewDialogOpen(false);
                }}
              >
                {t("theme.set_active")}
              </Button>
            )}
            {selectedTheme && selectedTheme.short !== "default" && (
              <Button
                variant="soft"
                color="blue"
                onClick={() => {
                  setThemeToUpdate(selectedTheme);
                  setUpdateDialogOpen(true);
                }}
                className="gap-2"
              >
                <RefreshCw size={16} />
                {t("theme.update")}
              </Button>
            )}
            {selectedTheme && selectedTheme.short !== "default" && (
              <Button
                size="2"
                variant="solid"
                color="red"
                onClick={() => {
                  setThemeToDelete(selectedTheme);
                  setDeleteDialogOpen(true);
                }}
              >
                {t("common.delete")}
              </Button>
            )}
          </Flex>
        </Dialog.Content>
      </Dialog.Root>

      {/* 删除确认对话框 */}
      <Dialog.Root
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          if (!deletingTheme) setDeleteDialogOpen(open);
        }}
      >
        <Dialog.Content maxWidth="400px">
          <Dialog.Title>{t("theme.confirm_delete")}</Dialog.Title>
          <Dialog.Description>
            {t("theme.delete_warning", { themeName: themeToDelete?.name })}
          </Dialog.Description>
          <Flex gap="3" mt="4" justify="end">
            <Dialog.Close>
              <Button variant="soft" color="gray" disabled={deletingTheme}>
                {t("common.cancel")}
              </Button>
            </Dialog.Close>
            <Button
              color="red"
              disabled={deletingTheme}
              onClick={async () => {
                if (!themeToDelete) return;
                await deleteTheme(themeToDelete.short);
              }}
            >
              {t("common.delete")}
            </Button>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>

      {/* 更新主题对话框 */}
      <Dialog.Root
        open={updateDialogOpen}
        onOpenChange={(open) => {
          if (!updating) setUpdateDialogOpen(open);
        }}
      >
        <Dialog.Content maxWidth="500px">
          <Dialog.Title>{t("theme.update")}</Dialog.Title>
          <Dialog.Description>
            {t("theme.update_description")}
          </Dialog.Description>

          <Box className="space-y-4 mt-4">
            {/* Auto Mode Explanation */}
            <Flex direction="column" gap="2">
              <Text size="2" color="gray" className="mt-2">
                {t("theme.update_mode_auto_description")}
              </Text>
            </Flex>
          </Box>

          <Flex gap="3" mt="4" justify="end">
            <Dialog.Close>
              <Button variant="soft" color="gray" disabled={updating}>
                {t("common.cancel")}
              </Button>
            </Dialog.Close>
            <Button
              color="blue"
              disabled={updating}
              onClick={async () => {
                if (themeToUpdate) {
                  await updateTheme(themeToUpdate.short);
                }
              }}
            >
              {updating ? (
                <Box className="animate-spin mr-2">
                  <RefreshCw size={16} />
                </Box>
              ) : null}
              {t("theme.update")}
            </Button>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>

      {/* 导入主题对话框 */}
      <Dialog.Root
        open={importDialogOpen}
        onOpenChange={(open) => {
          if (importChecking || importInstalling) return;
          setImportDialogOpen(open);
          if (!open) {
            setImportUrl("");
            setImportPreviewUrl("");
            setImportPreview(null);
            setImportError(null);
          }
        }}
      >
        <Dialog.Content maxWidth="520px">
          <Dialog.Title>{t("theme.import_title")}</Dialog.Title>
          <Dialog.Description>
            {t("theme.import_description")}
          </Dialog.Description>

          <Box className="space-y-4 mt-4">
            <Flex gap="2">
              <Box className="flex-1">
                <TextField.Root
                  placeholder="https://github.com/owner/repo"
                  value={importUrl}
                  onChange={(e) => {
                    setImportUrl(e.target.value);
                    setImportPreview(null);
                    setImportPreviewUrl("");
                    setImportError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !importChecking) {
                      previewImportTheme();
                    }
                  }}
                  disabled={importChecking || importInstalling}
                />
              </Box>
              <Button
                onClick={previewImportTheme}
                disabled={
                  !importUrl.trim() || importChecking || importInstalling
                }
                className="gap-2"
              >
                {importChecking ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Search size={16} />
                )}
                {t("theme.import_check")}
              </Button>
            </Flex>

            {importError && (
              <Callout.Root color="red" size="1">
                <Callout.Icon>
                  <AlertTriangle size={16} />
                </Callout.Icon>
                <Callout.Text>{importError}</Callout.Text>
              </Callout.Root>
            )}

            {importPreview && (
              <Box>
                <Separator size="4" className="my-3" />
                <Card className="p-4">
                  <Flex direction="column" gap="2">
                    <Flex gap="2" align="center">
                      <Text size="2" weight="bold" color="gray" wrap="nowrap">
                        {t("theme.name")}
                      </Text>
                      <Text size="3" weight="bold">
                        {importPreview.theme.name}
                      </Text>
                    </Flex>
                    <Flex gap="2" align="center">
                      <Text size="2" weight="bold" color="gray" wrap="nowrap">
                        {t("theme.version")}
                      </Text>
                      <Text size="3">{importPreview.theme.version}</Text>
                    </Flex>
                    <Flex gap="2" align="center">
                      <Text size="2" weight="bold" color="gray" wrap="nowrap">
                        {t("theme.author")}
                      </Text>
                      <Text size="3">{importPreview.theme.author}</Text>
                    </Flex>
                    {importPreview.theme.description && (
                      <Flex gap="2" align="center">
                        <Text
                          size="2"
                          weight="bold"
                          color="gray"
                          wrap="nowrap"
                        >
                          {t("common.description")}
                        </Text>
                        <Text size="3">
                          {importPreview.theme.description}
                        </Text>
                      </Flex>
                    )}
                  </Flex>

                  {importPreview.exists && (
                    <Callout.Root color="orange" size="1" className="mt-3">
                      <Callout.Icon>
                        <AlertTriangle size={16} />
                      </Callout.Icon>
                      <Callout.Text>
                        {t("theme.import_exists_warning")}
                      </Callout.Text>
                    </Callout.Root>
                  )}
                </Card>
              </Box>
            )}
          </Box>

          <Flex gap="3" mt="4" justify="end">
            <Dialog.Close>
              <Button variant="soft" color="gray" disabled={importChecking || importInstalling}>
                {t("common.cancel")}
              </Button>
            </Dialog.Close>
            {importPreview && (
              <Button
                onClick={confirmImportTheme}
                disabled={importInstalling || importUrl.trim() !== importPreviewUrl}
                className="gap-2"
              >
                {importInstalling && (
                  <Loader2 size={16} className="animate-spin" />
                )}
                {t("theme.import_confirm")}
              </Button>
            )}
          </Flex>
        </Dialog.Content>
      </Dialog.Root>

      <label className="text-muted-foreground text-sm">
        {t("theme.find_more")}
        <a
          href="/admin/market/themes"
          className="text-accent-9"
        >
          {t("market.themes")}
        </a>
      </label>

      <Dialog.Root open={Boolean(sharedOriginConfirm)} onOpenChange={(open) => { if (!open) setSharedOriginConfirm(null); }}>
        <Dialog.Content maxWidth="460px">
          <Dialog.Title>{t("theme.shared_origin_enable_title", "允许第三方主题与管理台同源并切换")}</Dialog.Title>
          <Dialog.Description>
            {t("theme.shared_origin_enable_desc", "当前为单域名模式。启用第三方主题将同时开启“允许第三方主题与管理台同源”，其脚本可访问管理台同源权限。请确认该主题来源可信。")}
          </Dialog.Description>
          <Flex justify="end" gap="2" mt="4">
            <Dialog.Close><Button variant="soft" color="gray">{t("common.cancel")}</Button></Dialog.Close>
            <Button onClick={confirmSharedOriginTheme}>{t("theme.shared_origin_confirm", "确认开启并切换")}</Button>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>
      <SensitiveActionDialog request={sharedOriginAction} onClose={() => setSharedOriginAction(null)} />
    </Box>
  );
};

export default ThemePage;
