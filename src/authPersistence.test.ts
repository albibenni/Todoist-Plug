import type { App, ObsidianProtocolData, PluginManifest } from "obsidian";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { TodoistApi } from "./api";
import TodoistPlugin from "./main";
import {
  createAuthorizationRequest,
  exchangeAuthorizationCode,
  refreshAccessToken,
} from "./oauth";
import { DEFAULT_SETTINGS, type TodoistPluginSettings } from "./types";

vi.mock("./oauth", () => ({
  OAUTH_PROTOCOL_ACTION: "todoist-plug-auth",
  createAuthorizationRequest: vi.fn(),
  exchangeAuthorizationCode: vi.fn(),
  refreshAccessToken: vi.fn(),
}));

describe("Todoist authentication persistence", () => {
  const accessId = "todoist-plug-oauth-access-token";
  const refreshId = "todoist-plug-oauth-refresh-token";
  let secrets: Map<string, string>;
  let savedSettings: TodoistPluginSettings;
  let app: App;
  let instances: TodoistPlugin[];

  function createPlugin() {
    const plugin = new TodoistPlugin(app, {} as PluginManifest);
    vi.spyOn(plugin, "loadData").mockImplementation(async () => ({
      ...savedSettings,
    }));
    vi.spyOn(plugin, "saveData").mockImplementation(
      async (settings: TodoistPluginSettings) => {
        savedSettings = { ...settings };
      },
    );
    instances.push(plugin);
    return plugin;
  }

  beforeEach(() => {
    secrets = new Map();
    savedSettings = { ...DEFAULT_SETTINGS };
    instances = [];
    app = {
      secretStorage: {
        getSecret: (id: string) => secrets.get(id) ?? null,
        setSecret: (id: string, value: string) => secrets.set(id, value),
      },
    } as unknown as App;
    vi.mocked(createAuthorizationRequest).mockReset();
    vi.mocked(exchangeAuthorizationCode).mockReset();
    vi.mocked(refreshAccessToken).mockReset();
  });

  afterEach(() => {
    instances.forEach((plugin) => plugin.onunload());
    vi.restoreAllMocks();
  });

  it("restores an OAuth connection in a fresh plugin instance without reconnecting", async () => {
    const plugin = createPlugin();
    let callback: ((params: ObsidianProtocolData) => unknown) | undefined;
    vi.spyOn(plugin, "registerObsidianProtocolHandler").mockImplementation(
      (_action, handler) => {
        callback = handler;
      },
    );
    vi.spyOn(window, "open").mockReturnValue({
      location: { replace: vi.fn() },
      close: vi.fn(),
    } as unknown as Window);
    vi.mocked(createAuthorizationRequest).mockResolvedValue({
      state: "test-state",
      verifier: "test-verifier",
      authorizationUrl: "https://example.com/authorize",
    });
    vi.mocked(exchangeAuthorizationCode).mockResolvedValue({
      access_token: "test-access-value",
      refresh_token: "test-refresh-value",
      expires_in: 3600,
      token_type: "Bearer",
    });

    await plugin.onload();
    await plugin.startOAuthConnection();
    if (!callback) throw new Error("OAuth callback was not registered");
    callback({
      action: "todoist-plug-auth",
      code: "test-code",
      state: "test-state",
    });
    await vi.waitFor(() => expect(plugin.api).not.toBeNull());

    expect(secrets.get(accessId)).toBe("test-access-value");
    expect(secrets.get(refreshId)).toBe("test-refresh-value");
    expect(savedSettings.oauthAccessTokenSecret).toBe(accessId);
    expect(savedSettings.oauthRefreshTokenSecret).toBe(refreshId);
    expect(JSON.stringify(savedSettings)).not.toContain("test-access-value");
    expect(JSON.stringify(savedSettings)).not.toContain("test-refresh-value");

    plugin.onunload();
    const restarted = createPlugin();
    await restarted.onload();

    expect(restarted.api).not.toBeNull();
    expect(restarted.todoistService).not.toBeNull();
    expect(secrets.get(accessId)).toBe("test-access-value");
    expect(secrets.get(refreshId)).toBe("test-refresh-value");
    expect(exchangeAuthorizationCode).toHaveBeenCalledOnce();
    expect(refreshAccessToken).not.toHaveBeenCalled();
  });

  it("restores a personal token through its saved secret reference", async () => {
    savedSettings.apiToken = "personal-todoist-token";
    secrets.set("personal-todoist-token", "test-personal-value");
    const plugin = createPlugin();
    await plugin.onload();
    plugin.onunload();

    const restarted = createPlugin();
    const saveData = vi.spyOn(restarted, "saveData");
    await restarted.onload();

    expect(restarted.api).not.toBeNull();
    expect(restarted.getApiToken()).toBe("test-personal-value");
    expect(saveData).not.toHaveBeenCalled();
  });

  it("saves rotated tokens when starting with an expired OAuth connection", async () => {
    savedSettings = {
      ...savedSettings,
      oauthAccessTokenSecret: accessId,
      oauthRefreshTokenSecret: refreshId,
      oauthExpiresAt: Date.now() - 1000,
    };
    secrets.set(accessId, "expired-access-value");
    secrets.set(refreshId, "old-refresh-value");
    vi.mocked(refreshAccessToken).mockResolvedValue({
      access_token: "rotated-access-value",
      refresh_token: "rotated-refresh-value",
      expires_in: 3600,
      token_type: "Bearer",
    });

    const plugin = createPlugin();
    await plugin.onload();

    expect(refreshAccessToken).toHaveBeenCalledWith("old-refresh-value");
    expect(secrets.get(accessId)).toBe("rotated-access-value");
    expect(secrets.get(refreshId)).toBe("rotated-refresh-value");
    expect(savedSettings.oauthExpiresAt).toBeGreaterThan(Date.now());
    expect(plugin.api).not.toBeNull();
  });

  it("lets Verify connection recover after a startup refresh failure without reconnecting", async () => {
    savedSettings = {
      ...savedSettings,
      oauthAccessTokenSecret: accessId,
      oauthRefreshTokenSecret: refreshId,
      oauthExpiresAt: Date.now() - 1000,
    };
    secrets.set(accessId, "expired-access-value");
    secrets.set(refreshId, "saved-refresh-value");
    vi.mocked(refreshAccessToken).mockRejectedValueOnce(
      new Error("Network unavailable"),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});

    const plugin = createPlugin();
    const saveData = vi.spyOn(plugin, "saveData");
    let verifyConnection: (() => unknown) | undefined;
    vi.spyOn(plugin, "addCommand").mockImplementation((command) => {
      if (command.id === "verify-todoist-connection") {
        verifyConnection = command.callback;
      }
      return command;
    });
    const getProjects = vi
      .spyOn(TodoistApi.prototype, "getProjects")
      .mockResolvedValue([]);
    await plugin.onload();

    expect(plugin.api).toBeNull();
    expect(secrets.get(accessId)).toBe("expired-access-value");
    expect(secrets.get(refreshId)).toBe("saved-refresh-value");
    expect(saveData).not.toHaveBeenCalled();
    expect(savedSettings.oauthRefreshTokenSecret).toBe(refreshId);

    vi.mocked(refreshAccessToken).mockResolvedValue({
      access_token: "recovered-access-value",
      refresh_token: "recovered-refresh-value",
      expires_in: 3600,
      token_type: "Bearer",
    });
    if (!verifyConnection) throw new Error("Verify command was not registered");
    await verifyConnection();

    expect(plugin.api).not.toBeNull();
    expect(secrets.get(refreshId)).toBe("recovered-refresh-value");
    expect(getProjects).toHaveBeenCalledOnce();
  });
});
