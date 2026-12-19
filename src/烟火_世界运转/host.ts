interface HostVars {
  get(option: VariableOption): Record<string, any>;
  update(updater: (vars: Record<string, any>) => Record<string, any>, option: VariableOption): Record<string, any>;
  del(path: string, option: VariableOption): { variables: Record<string, any>; delete_occurred: boolean };
  insertOrAssign(variables: Record<string, any>, option: VariableOption): Record<string, any>;
  scriptId(): string;
}

interface HostChat {
  messages(range: number | string, options?: Omit<GetChatMessagesOption, 'include_swipes'> & { include_swipes?: false }): ChatMessage[];
  lastMessageId(): number;
  currentChatId(): string | null;
  currentSwipe(messageId: number): number;
  insertInput?(text: string): boolean;
}

interface HostEvents {
  onMessageReceived(listener: (messageId: number) => void): EventOnReturn;
  onMessageDeleted(listener: () => void): EventOnReturn;
  onMessageSwiped(listener: (messageId?: number) => void): EventOnReturn;
  onChatChanged(listener: (chatId: string) => void): EventOnReturn;
  emit?(eventName: string, payload?: unknown): void;
}

interface HostPersona {
  name(): string | null;
  description(): string;
}

interface HostModel {
  list(api: { apiurl: string; key?: string }): Promise<string[]>;
  raw(config: GenerateRawConfig): Promise<string | GenerateDetailedResult>;
  stop(generationId: string): boolean;
}

interface HostMacros { expand(text: string): string; }

interface HostEjs {
  prepareContext(): Promise<Record<string, any>>;
  evaluate(text: string, env: Record<string, any>): Promise<string | null>;
  syntaxError(text: string): Promise<string>;
}

interface HostWorldbook {
  boundNames(): { primary: string | null; additional: string[] };
  boundNamesOf?(name: string): { primary: string | null; additional: string[] };
  groupMemberNames?(): string[];
  chatName(): string | null;
  getOrCreateChat?(): Promise<string>;
  globalNames(): string[];
  entries(name: string): Promise<WorldbookEntry[]>;
  update(name: string, updater: (entries: WorldbookEntry[]) => TypeFest.PartialDeep<WorldbookEntry>[]): Promise<void>;
  create(name: string, entries: TypeFest.PartialDeep<WorldbookEntry>[]): Promise<void>;
  remove(name: string, predicate: (entry: WorldbookEntry) => boolean): Promise<void>;
}

interface HostAcu { tables(): any; }

interface Host {
  vars: HostVars;
  chat: HostChat;
  events: HostEvents;
  worldbook: HostWorldbook;
  persona: HostPersona;
  model: HostModel;
  macros: HostMacros;
  ejs: HostEjs;
  acu: HostAcu;
}

const tryOr = <T>(fn: () => T, fallback: T): T => { try { return fn(); } catch { return fallback; } };
const readBound = (name: string) => tryOr(() => {
  const b = getCharWorldbookNames(name);
  return { primary: b?.primary ?? null, additional: [...(b?.additional ?? [])] };
}, { primary: null, additional: [] });

function createTavernHost(): Host {
  return {
    vars: {
      get: option => getVariables(option),
      update: (updater, option) => updateVariablesWith(updater, option),
      del: (path, option) => deleteVariable(path, option),
      insertOrAssign: (variables, option) => insertOrAssignVariables(variables, option),
      scriptId: () => getScriptId(),
    },
    chat: {
      messages: (range, options) => getChatMessages(range, options),
      lastMessageId: () => getLastMessageId(),
      currentSwipe: messageId => {
        const msg = getChatMessages(messageId, { include_swipes: true })[0];
        if (!msg) throw Error(`楼层 #${messageId} 无法读取当前分支`);
        return msg.swipe_id;
      },
      currentChatId: () => tryOr(() => SillyTavern.getCurrentChatId(), null),
      insertInput: text => tryOr(() => {
        const doc = window.parent?.document ?? document;
        const el = doc.querySelector<HTMLTextAreaElement>('#send_textarea');
        if (!el) return false;
        const cur = el.value.trim();
        el.value = cur ? `${cur}\n${text}` : text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.focus();
        return true;
      }, false),
    },
    events: {
      onMessageReceived: l => eventOn(tavern_events.MESSAGE_RECEIVED, l),
      onMessageDeleted: l => eventOn(tavern_events.MESSAGE_DELETED, l),
      onMessageSwiped: l => eventOn(tavern_events.MESSAGE_SWIPED, l),
      onChatChanged: l => eventOn(tavern_events.CHAT_CHANGED, l),
      emit: (eventName, payload) => { try { void eventEmit(eventName as EventType, payload); } catch { /* ignore */ } },
    },
    persona: {
      name: () => tryOr(() => getCurrentPersonaName() ?? null, null),
      description: () => tryOr(() => String(getPersona('current')?.description ?? ''), ''),
    },
    model: {
      list: api => getModelList(api),
      raw: config => generateRaw(config),
      stop: id => stopGenerationById(id),
    },
    macros: { expand: text => substitudeMacros(text) },
    ejs: {
      prepareContext: async () => {
        if (typeof EjsTemplate === 'undefined' || typeof EjsTemplate.prepareContext !== 'function') throw Error('EjsTemplate 尚未就绪或未安装');
        return await EjsTemplate.prepareContext();
      },
      evaluate: async (text, env) => {
        if (typeof EjsTemplate === 'undefined') return null;
        const tpl = EjsTemplate as unknown as { evalTemplate?: (code: string, context?: Record<string, any>) => Promise<string> };
        const fn = typeof tpl.evalTemplate === 'function' ? tpl.evalTemplate : typeof EjsTemplate.evaltemplate === 'function' ? EjsTemplate.evaltemplate : null;
        return fn ? await fn.call(EjsTemplate, text, env) : null;
      },
      syntaxError: async text => (typeof EjsTemplate === 'undefined' || typeof EjsTemplate.getSyntaxErrorInfo !== 'function' ? '' : await EjsTemplate.getSyntaxErrorInfo(text)),
    },
    acu: {
      tables: () => tryOr(() => ((window.parent as any)?.AutoCardUpdaterAPI ?? (window as any).AutoCardUpdaterAPI)?.exportTableAsJson?.(), undefined),
    },
    worldbook: {
      boundNames: () => readBound('current'),
      boundNamesOf: name => readBound(name),
      groupMemberNames: () => tryOr(() => {
        const gid = SillyTavern.groupId;
        if (!gid) return [];
        const g = (SillyTavern.groups ?? []).find((item: { id?: unknown }) => String(item?.id) === String(gid));
        return Array.isArray(g?.members) ? [...g.members] : [];
      }, []),
      chatName: () => tryOr(() => getChatWorldbookName('current') ?? null, null),
      getOrCreateChat: () => getOrCreateChatWorldbook('current'),
      globalNames: () => tryOr(() => [...(getGlobalWorldbookNames() ?? [])], []),
      entries: name => getWorldbook(name),
      update: async (name, updater) => { await updateWorldbookWith(name, updater); },
      create: async (name, entries) => { await createWorldbookEntries(name, entries); },
      remove: async (name, predicate) => { await deleteWorldbookEntries(name, predicate); },
    },
  };
}

let current: Host = createTavernHost();
const useHost = (): Host => current;
const injectHostForTest = (next: Partial<Host>) => { current = { ...current, ...next }; };

export { createTavernHost, injectHostForTest, useHost };
export type { Host, HostAcu, HostChat, HostEjs, HostEvents, HostMacros, HostModel, HostPersona, HostVars, HostWorldbook };
