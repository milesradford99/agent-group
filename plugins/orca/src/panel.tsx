// Session Context panel. Everything shown here is plain files the user and agents can read:
// this worktree's context.md, what other Sessions changed since this one last looked, the
// Session's own history, and every Session in the repository. No hidden summaries.

import {
  atom,
  Badge,
  Button,
  Callout,
  CodeView,
  EmptyState,
  Heading,
  KeyValue,
  List,
  ListItem,
  Markdown,
  on,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  Spinner,
  Stack,
  Tab,
  Tabs,
  Text,
  Textarea,
  type PanelContext,
} from "orca";

import type { AgentChoice, ContextCommitView, PanelState, SessionView } from "./protocol";

const panelState = atom<PanelState | null>(null);
const failure = atom<string | null>(null);
const busy = atom(false);
const tab = atom("tab", "context", { persist: "workspace" });
const editing = atom(false);
const draft = atom("draft", "");
const handoffAgent = atom<AgentChoice>("handoffAgent", "codex", { persist: "plugin" });
const selectedCommit = atom<{ commit: string; sessionId?: string } | null>(null);
const patch = atom<string | null>(null);
const selectedSession = atom<string | null>(null);
const sessionText = atom<string | null>(null);

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function run<T>(action: () => Promise<T>): Promise<T | undefined> {
  set(busy, true);
  set(failure, null);
  try {
    return await action();
  } catch (error) {
    set(failure, errorText(error));
    return undefined;
  } finally {
    set(busy, false);
  }
}

async function refresh(): Promise<void> {
  try {
    set(panelState, await plugin.request("state", {}));
    set(failure, null);
  } catch (error) {
    set(failure, errorText(error));
  }
}

async function showCommit(commit: string, sessionId?: string): Promise<void> {
  set(selectedCommit, sessionId ? { commit, sessionId } : { commit });
  set(patch, null);
  const result = await run(() =>
    plugin.request("show", sessionId ? { commit, sessionId } : { commit }),
  );
  if (result) set(patch, result.truncated ? `${result.patch}\n… (truncated)` : result.patch);
}

async function showSession(sessionId: string): Promise<void> {
  set(selectedSession, sessionId);
  set(sessionText, null);
  const result = await run(() => plugin.request("session.read", { sessionId }));
  if (result) set(sessionText, result.text);
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on("changed", () => void refresh()),
    on("workspace.changed", () => void refresh()),
  );
  void refresh();
}

function CommitList({
  commits,
  label,
  sessionId,
}: {
  commits: ContextCommitView[];
  label: string;
  sessionId?: string;
}) {
  const selected = read(selectedCommit);
  return (
    <List label={label}>
      {commits.map((commit) => (
        <ListItem
          key={commit.commit}
          icon="file-text"
          title={sessionId ? commit.subject : commit.sessions.join(", ")}
          description={`${commit.commit.slice(0, 8)} · ${new Date(commit.at).toLocaleString()}`}
          current={selected?.commit === commit.commit}
          onPress={() => void showCommit(commit.commit, sessionId)}
        />
      ))}
    </List>
  );
}

function PatchView() {
  const text = read(patch);
  if (!read(selectedCommit)) return null;
  if (text === null) return <Spinner label="Loading change" />;
  return (
    <CodeView
      label="Context change"
      code={text || "(no textual change)"}
      language="diff"
      wrap
      maxHeight="md"
    />
  );
}

function ContextTab({ state }: { state: Extract<PanelState, { kind: "ready" }> }) {
  if (read(editing)) {
    return (
      <Stack gap="sm">
        <Textarea
          label="context.md"
          labelHidden
          rows={18}
          value={read(draft)}
          onChange={(value) => set(draft, value)}
        />
        <Row gap="xs" justify="end">
          <Button variant="ghost" onPress={() => set(editing, false)}>
            Cancel
          </Button>
          <Button
            icon="check"
            disabled={read(busy)}
            onPress={() =>
              void run(async () => {
                set(panelState, await plugin.request("context.write", { text: read(draft) }));
                set(editing, false);
              })
            }
          >
            Save
          </Button>
        </Row>
        <Text muted size="xs">
          Saved into Context Git, so every version stays recoverable. Agents pick it up on their
          next prompt.
        </Text>
      </Stack>
    );
  }
  return (
    <Stack gap="sm">
      <Row gap="xs">
        <Button
          variant="outline"
          icon="file-text"
          onPress={() => void run(() => plugin.request("context.open", {}))}
        >
          Open file
        </Button>
        <Button
          variant="ghost"
          icon="edit"
          onPress={() => {
            set(draft, state.context);
            set(editing, true);
          }}
        >
          Edit here
        </Button>
      </Row>
      {state.context.trim() ? (
        <Markdown content={state.truncated ? `${state.context}\n\n… (truncated)` : state.context} />
      ) : (
        <EmptyState
          icon="book"
          title="No context yet"
          description="The agent writes the Session's goal, decisions and next steps here on its first turn. You can also start it yourself."
        />
      )}
      <Text muted size="xs">
        {state.contextPath}
      </Text>
    </Stack>
  );
}

function AwarenessTab({ state }: { state: Extract<PanelState, { kind: "ready" }> }) {
  if (state.unseen.length === 0) {
    return (
      <EmptyState
        icon="check"
        title="Up to date"
        description="No other Session has changed its context since this one last looked."
      />
    );
  }
  const sessions = [...new Set(state.unseen.flatMap((commit) => commit.sessions))];
  return (
    <Stack gap="sm">
      <Callout
        tone="accent"
        title={`${sessions.length} Session${sessions.length === 1 ? "" : "s"} changed context`}
      >
        <Text size="sm">
          {sessions.join(", ")}. The agent here gets a command to read these changes with its next
          prompt; it decides what matters.
        </Text>
      </Callout>
      <CommitList label="Unseen context changes" commits={state.unseen} />
      <PatchView />
      <Row justify="end">
        <Button
          variant="ghost"
          icon="check"
          onPress={() =>
            void run(async () => {
              set(panelState, await plugin.request("seen", {}));
              set(selectedCommit, null);
            })
          }
        >
          Mark as seen
        </Button>
      </Row>
    </Stack>
  );
}

function SessionsTab({ sessions }: { sessions: SessionView[] }) {
  const selected = read(selectedSession);
  const text = read(sessionText);
  return (
    <Stack gap="sm">
      <List label="Sessions">
        {sessions.map((session) => (
          <ListItem
            key={session.id}
            icon={session.current ? "star" : "branch"}
            title={session.current ? `${session.id} (this worktree)` : session.id}
            description={[
              session.worktrees.length ? session.worktrees.join(", ") : "no worktree",
              session.lastAgent ? `last: ${session.lastAgent}` : null,
              session.updatedAt ? new Date(session.updatedAt).toLocaleString() : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            current={selected === session.id}
            onPress={() => void showSession(session.id)}
          />
        ))}
      </List>
      {selected ? (
        text === null ? (
          <Spinner label="Loading context" />
        ) : text.trim() ? (
          <Markdown content={text} />
        ) : (
          <Text muted>This Session has no context yet.</Text>
        )
      ) : null}
    </Stack>
  );
}

function Ready({ state }: { state: Extract<PanelState, { kind: "ready" }> }) {
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>{state.sessionId}</Heading>
        <Row gap="xs">
          {state.unseen.length ? (
            <Badge tone="accent">{`${state.unseen.length} new elsewhere`}</Badge>
          ) : null}
          <Badge>{state.source}</Badge>
        </Row>
      </Row>
      <KeyValue
        items={[
          { label: "Turns", value: String(state.turns) },
          { label: "Last agent", value: state.lastAgent?.agent ?? "none yet" },
        ]}
      />
      {state.lastAgent ? (
        <Text muted size="xs">
          Last prompt <RelativeTime at={Date.parse(state.lastAgent.at)} />
        </Text>
      ) : null}
      <Row gap="xs">
        <Select
          label="Hand off to"
          labelHidden
          value={read(handoffAgent)}
          options={[
            { value: "codex", label: "Codex" },
            { value: "claude", label: "Claude Code" },
          ]}
          onChange={(value) => set(handoffAgent, value as AgentChoice)}
        />
        <Button
          icon="agent"
          disabled={read(busy)}
          onPress={() => void run(() => plugin.request("handoff", { agent: read(handoffAgent) }))}
        >
          Hand off
        </Button>
      </Row>
      <Tabs label="Session context views" value={read(tab)} onChange={(value) => set(tab, value)}>
        <Tab value="context" label="Context" icon="book">
          <ContextTab state={state} />
        </Tab>
        <Tab
          value="awareness"
          label={state.unseen.length ? `Awareness (${state.unseen.length})` : "Awareness"}
          icon="bell"
        >
          <AwarenessTab state={state} />
        </Tab>
        <Tab value="history" label="History" icon="layers">
          {state.history.length ? (
            <Stack gap="sm">
              <CommitList
                label="Context history"
                commits={state.history}
                sessionId={state.sessionId}
              />
              <PatchView />
            </Stack>
          ) : (
            <Text muted>No saved versions yet.</Text>
          )}
        </Tab>
        <Tab value="sessions" label="Sessions" icon="branch">
          <SessionsTab sessions={state.sessions} />
        </Tab>
      </Tabs>
    </Stack>
  );
}

export default function Panel() {
  const state = read(panelState);
  const error = read(failure);
  return (
    <Stack gap="md">
      {error ? (
        <Callout tone="danger" title="Something went wrong">
          <Text size="sm">{error}</Text>
        </Callout>
      ) : null}
      {state === null ? <Spinner label="Loading Session context" /> : null}
      {state?.kind === "no-workspace" ? (
        <EmptyState
          icon="folder"
          title="No workspace focused"
          description="Open a worktree to see its Session context."
        />
      ) : null}
      {state?.kind === "unsupported" ? (
        <EmptyState icon="info" title="Not available here" description={state.reason} />
      ) : null}
      {state?.kind === "not-initialized" ? (
        <EmptyState
          icon="book"
          title="Give this repository explicit Session context"
          description="Each worktree gets a context.md its agents keep current, with full history and visibility across worktrees. Then run `agctx install claude` and `agctx install codex` once so agents receive it with every prompt."
        >
          <Button
            icon="rocket"
            disabled={read(busy)}
            onPress={() => void run(async () => set(panelState, await plugin.request("init", {})))}
          >
            Enable Session context
          </Button>
        </EmptyState>
      ) : null}
      {state?.kind === "ready" ? <Ready state={state} /> : null}
    </Stack>
  );
}
