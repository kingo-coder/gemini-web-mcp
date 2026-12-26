import type { ActiveTabInfo } from "@gemini-web-mcp/protocol";

interface PopupState {
  connectionState: "disconnected" | "connecting" | "connected";
  lastError: string | null;
  brokerPort: number;
  hasToken: boolean;
  paused: boolean;
  activeTabs: ActiveTabInfo[];
}

const statusPill = document.getElementById("status-pill") as HTMLSpanElement;
const statusDetail = document.getElementById("status-detail") as HTMLParagraphElement;
const pauseToggle = document.getElementById("pause-toggle") as HTMLInputElement;
const portInput = document.getElementById("port-input") as HTMLInputElement;
const tokenInput = document.getElementById("token-input") as HTMLInputElement;
const saveBtn = document.getElementById("save-btn") as HTMLButtonElement;
const tabsList = document.getElementById("tabs-list") as HTMLUListElement;

function render(state: PopupState): void {
  if (state.paused) {
    statusPill.textContent = "Paused";
    statusPill.className = "pill paused";
  } else if (state.connectionState === "connected") {
    statusPill.textContent = "Connected";
    statusPill.className = "pill connected";
  } else if (state.connectionState === "connecting") {
    statusPill.textContent = "Connecting";
    statusPill.className = "pill connecting";
  } else {
    statusPill.textContent = "Disconnected";
    statusPill.className = "pill disconnected";
  }

  statusDetail.textContent =
    state.lastError ??
    (state.connectionState === "connected"
      ? `Linked to ws://127.0.0.1:${state.brokerPort}`
      : "Local MCP bridge for gemini.google.com");

  pauseToggle.checked = state.paused;
  portInput.value = String(state.brokerPort);
  tokenInput.placeholder = state.hasToken
    ? "Token saved (paste new token to replace)"
    : "Paste 64-char local token";

  tabsList.innerHTML = "";
  if (state.activeTabs.length === 0) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "No open gemini.google.com tabs";
    tabsList.appendChild(li);
    return;
  }

  for (const tab of state.activeTabs) {
    const li = document.createElement("li");
    const titleSpan = document.createElement("span");
    titleSpan.className = "tab-title";
    titleSpan.textContent = tab.title || tab.url;
    li.appendChild(titleSpan);

    if (tab.inGroup) {
      const badge = document.createElement("span");
      badge.className = "tab-badge";
      badge.textContent = "MCP";
      li.appendChild(badge);
    }

    li.addEventListener("click", () => {
      void chrome.runtime.sendMessage({ popupAction: "focus_tab", tabId: tab.tabId });
    });
    tabsList.appendChild(li);
  }
}

async function refresh(): Promise<void> {
  const state = (await chrome.runtime.sendMessage({
    popupAction: "get_state",
  })) as PopupState;
  if (state) render(state);
}

saveBtn.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({
    popupAction: "save_config",
    brokerPort: Number(portInput.value),
    pairingToken: tokenInput.value,
  });
  tokenInput.value = "";
  setTimeout(() => void refresh(), 300);
});

pauseToggle.addEventListener("change", async () => {
  await chrome.runtime.sendMessage({
    popupAction: "toggle_pause",
    paused: pauseToggle.checked,
  });
  await refresh();
});

void refresh();
