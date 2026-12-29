import { QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type View = "inbox" | "starred" | "sent" | "archive" | "spam" | "trash";
export type Mode = "inbox" | "forward" | "both" | "paused";
export type Person = { name: string; email: string };
export type Thread = {
  id: string; address: string; subject: string; who: string; snippet: string; folder: string;
  unread: number; starred: number; messages: number; lastAt: number; files: Attachment[];
};
export type Attachment = { id: string; name: string; type: string; size: number };
export type Message = {
  id: string; direction: "in" | "out"; fromName: string; fromEmail: string; replyTo: string | null; to: Person[]; cc: Person[]; bcc: Person[];
  subject: string; text: string; html: number; remoteImages: number; unverified: number; at: number;
  files: Attachment[];
};
export type Conversation = Pick<Thread, "id" | "address" | "subject" | "folder" | "unread" | "starred"> & { messages: Message[] };
export type Address = { id: string; email: string; zoneId: string; mode: Mode; colour: number; recent: number; forwardTo: string | null; replaced: number; lastAt: number | null; unread: number; mine: boolean; people: string[] };
export type Member = { id: string; name: string; username: string; owner: number; waiting: number; addresses: string[] };
export type Brand = { name: string; colour: string; icon: number };
export type Domain = { id: string; name: string; receiving: boolean; sending: boolean | null; elsewhere: { email: string; to: string }[]; broken: string[]; error?: string };

export type Draft = {
  id: string; from?: string; to: string[]; cc: string[]; bcc: string[]; subject: string; html: string; replyTo?: string;
  files?: Pick<Attachment, "id" | "name" | "size">[]; at?: number;
};

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function api<T = void>(method: string, path: string, body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body && !form ? { "Content-Type": "application/json" } : undefined,
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError("You are offline. Check your connection and try again", 0);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? "Something went wrong on the server", res.status);
  return data;
}

export const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 10_000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500) } },
});

const get = <T,>(key: unknown[], path: string, options: { every?: number; enabled?: boolean } = {}) =>
  // eslint-disable-next-line react-hooks/rules-of-hooks
  useQuery<T>({ queryKey: key, queryFn: () => api<T>("GET", path), refetchInterval: options.every, enabled: options.enabled });

export const useMe = () => get<{ id: string; name: string; username: string; owner: boolean; pushKey: string | null; onboarding: boolean; cloudflare: boolean; ai: { by: string; company: string } | null }>(["me"], "/me");
export const useSite = () => get<{ ready: boolean; canSetUp: boolean; brand: Brand }>(["state"], "/state");
export const useTeam = (enabled = true) => get<Member[]>(["team"], "/team", { enabled });
export const useCounts = () => get<{ inbox: number; spam: number; drafts: number }>(["mail", "counts"], "/counts", { every: 20_000 });
export const useConversation = (id?: string) => get<Conversation>(["mail", "thread", id], `/threads/${id}`, { enabled: !!id });
export const useDrafts = (enabled = true) => get<Draft[]>(["mail", "drafts"], "/drafts", { enabled });
export const usePeople = () => get<Person[]>(["people"], "/people");
export const usePerson = (email: string, except: string) =>
  get<{ since: number | null; threads: { id: string; subject: string; at: number }[]; files: Attachment[] }>(["person", email, except], `/people/${encodeURIComponent(email)}?except=${except}`);
/** All of them for the owner, who manages them; `mine` marks the ones whose mail you read. */
export const useAddresses = () => get<Address[]>(["addresses"], "/addresses");
export const useDomains = (enabled = true) => get<Domain[]>(["domains"], "/addresses/domains", { enabled });

export const refreshMail = () => client.invalidateQueries({ queryKey: ["mail"] });
export const refreshAddresses = () =>
  Promise.all([client.invalidateQueries({ queryKey: ["addresses"] }), client.invalidateQueries({ queryKey: ["domains"] })]);

export type Change = { ids: string[]; folder?: string; starred?: boolean; unread?: boolean };
export function useChange() {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (change: Change) => api("PATCH", "/threads", change),
    onSettled: () => cache.invalidateQueries({ queryKey: ["mail"] }),
  });
}
