import {
  extractChatIdFromUrl,
  extractProjectIdFromUrl,
  type ChatSummary,
  type ListChatsResult,
  type ProjectRef,
} from "@gemini-web-mcp/protocol";
import {
  DEFAULT_SELECTORS,
  queryAllFirst,
  queryFirst,
  type SelectorCatalog,
} from "./selectors.js";

function toAbsoluteGeminiUrl(href: string): string {
  if (href.startsWith("https://")) return href;
  if (href.startsWith("/")) return `https://gemini.google.com${href}`;
  return `https://gemini.google.com/${href}`;
}

/**
 * Extracts all projects/notebooks listed in Gemini's left sidebar (<project-sidenav-list>),
 * and identifies the currently active parent project (if any).
 */
export function extractSidebarProjects(
  doc: Document,
  selectors: SelectorCatalog = DEFAULT_SELECTORS,
): { projects: ProjectRef[]; activeProject?: ProjectRef } {
  const links = queryAllFirst<HTMLAnchorElement>(doc, selectors.projectSidenavLink);
  const seen = new Set<string>();
  const projects: ProjectRef[] = [];
  let activeProject: ProjectRef | undefined;

  for (const a of links) {
    const rawHref = a.getAttribute("href");
    if (!rawHref) continue;
    const url = toAbsoluteGeminiUrl(rawHref);
    const id = extractProjectIdFromUrl(url);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const title =
      a.getAttribute("aria-label")?.trim() ||
      a.querySelector(".title-text")?.textContent?.trim() ||
      a.textContent?.trim() ||
      id;

    const ref: ProjectRef = { id, title, url };
    projects.push(ref);

    if (
      a.getAttribute("aria-current") === "page" ||
      a.classList.contains("is-active") ||
      a.classList.contains("mdc-list-item--activated")
    ) {
      activeProject = ref;
    }
  }

  return { projects, ...(activeProject ? { activeProject } : {}) };
}

/**
 * Extracts child chats from a Gemini Project / Notebook landing page (/notebook/<uuid>)
 * using the verified <project-chat-history> / <project-chat-row> DOM structure.
 */
export function extractProjectLandingChats(
  doc: Document,
  currentUrl: string,
  selectors: SelectorCatalog = DEFAULT_SELECTORS,
): { project?: ProjectRef; chats: ChatSummary[] } {
  const projectId = extractProjectIdFromUrl(currentUrl);
  const rows = queryAllFirst<Element>(doc, selectors.projectChatRow);

  const titleEl = queryFirst<Element>(doc, selectors.projectLandingTitle);
  const projectTitle = titleEl?.textContent?.trim();

  const project: ProjectRef | undefined = projectId
    ? {
        id: projectId,
        title: projectTitle || projectId,
        url: currentUrl,
      }
    : undefined;

  const chats: ChatSummary[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    const link = queryFirst<HTMLAnchorElement>(row, selectors.projectChatLink);
    const rawHref = link?.getAttribute("href");
    if (!rawHref) continue;
    const url = toAbsoluteGeminiUrl(rawHref);
    const chatId = extractChatIdFromUrl(url);
    if (!chatId || seen.has(chatId)) continue;
    seen.add(chatId);

    const title =
      row.querySelector('[data-test-id="chat-title"]')?.textContent?.trim() ||
      link?.getAttribute("aria-label")?.trim() ||
      link?.textContent?.trim() ||
      chatId;
    const timestamp =
      row.querySelector('[data-test-id="chat-timestamp"]')?.textContent?.trim() || undefined;
    const subtitle =
      row.querySelector('[data-test-id="chat-subtitle"]')?.textContent?.trim() || undefined;

    chats.push({
      chatId,
      title,
      url,
      ...(timestamp ? { timestamp } : {}),
      ...(subtitle ? { subtitle } : {}),
      ...(projectId ? { projectId } : {}),
    });
  }

  return { ...(project ? { project } : {}), chats };
}

/**
 * Extracts standalone recent chats from Gemini's left sidebar (<conversations-list>).
 */
export function extractSidebarChats(
  doc: Document,
  selectors: SelectorCatalog = DEFAULT_SELECTORS,
): ChatSummary[] {
  const links = queryAllFirst<HTMLAnchorElement>(doc, selectors.sidebarConversationLink);
  const seen = new Set<string>();
  const chats: ChatSummary[] = [];

  for (const a of links) {
    const rawHref = a.getAttribute("href");
    if (!rawHref) continue;
    const url = toAbsoluteGeminiUrl(rawHref);
    const chatId = extractChatIdFromUrl(url);
    if (!chatId || seen.has(chatId)) continue;
    seen.add(chatId);

    const title =
      a.getAttribute("aria-label")?.trim() ||
      a.querySelector(".conversation-title")?.textContent?.trim() ||
      a.textContent?.trim() ||
      chatId;

    chats.push({ chatId, title, url });
  }

  return chats;
}

/**
 * Unified chat & project discovery working across project landing pages and regular chats.
 */
export function listChatsAndProjectsFromDom(
  doc: Document,
  currentUrl: string,
  selectors: SelectorCatalog = DEFAULT_SELECTORS,
): ListChatsResult {
  const { projects, activeProject } = extractSidebarProjects(doc, selectors);
  const isProjectLanding =
    extractProjectIdFromUrl(currentUrl) !== undefined ||
    doc.querySelector("project-chat-history, project-editor-window-v2") !== null;

  if (isProjectLanding) {
    const landing = extractProjectLandingChats(doc, currentUrl, selectors);
    const resolvedProject = landing.project ?? activeProject;
    return {
      url: currentUrl,
      ...(resolvedProject ? { project: resolvedProject } : {}),
      projects,
      chats: landing.chats,
    };
  }

  const chats = extractSidebarChats(doc, selectors);
  return {
    url: currentUrl,
    ...(activeProject ? { project: activeProject } : {}),
    projects,
    chats,
  };
}
