import { PanelLeft } from "lucide-react";
import { type ButtonHTMLAttributes, createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { type Attachment, type Draft, useAddresses, useSite } from "./api.ts";

export const icon = { size: 18, strokeWidth: 1.8, "aria-hidden": true } as const;
export const small = { ...icon, size: 15 } as const;

export const localOf = (email: string) => (email.startsWith("*@") ? "Everything else" : email.slice(0, email.lastIndexOf("@")));
export const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1);

/** The coloured dot that says which of your addresses mail belongs to. Grey while the address is paused. */
export function Tag({ email }: { email: string }) {
  const addresses = useAddresses().data ?? [];
  const own = addresses.find((a) => a.email === email) ?? addresses.find((a) => a.email === `*@${domainOf(email)}`);
  return <span className="tag" role="img" aria-label={localOf(email)} title={email} style={{ background: own && own.mode !== "paused" ? `var(--tag-${own.colour})` : "var(--tag-off)" }} />;
}

export const isPicture = (f: Pick<Attachment, "type">) => /^image\/(png|jpeg|gif|webp)$/.test(f.type);

export const Mark = () => {
  const icon = useSite().data?.brand.icon;
  return icon ? <img className="mark" src={`/api/icon/192?v=${icon}`} alt="" /> : <Logo />;
};
const Logo = () => (
  <svg className="mark" viewBox="7.5 7.5 85 85" aria-hidden="true">
    <path style={{ fill: "light-dark(#d81e4a, #ff6b8a)" }} d="M35.882,47.742c0,-8.422 6.828,-15.25 15.25,-15.25h14.15c0.535,0 0.925,0.289 1.054,0.75h0.046c0,0 0,0.35 0,0.35v18.15c0.031,1.191 0.274,2.338 0.817,3.405c0.416,0.817 0.983,1.555 1.664,2.169c0.681,0.613 1.475,1.1 2.331,1.428c2.607,1.001 5.631,0.44 7.706,-1.428c0.584,-0.526 1.084,-1.143 1.477,-1.824c0.666,-1.154 0.97,-2.426 1.005,-3.75v-4c-0.039,-4.546 -1.015,-9.038 -3.008,-13.134c-1.828,-3.757 -4.458,-7.111 -7.668,-9.784c-3.993,-3.324 -8.853,-5.561 -13.977,-6.423c-2.707,-0.455 -5.477,-0.529 -8.204,-0.215c-3.213,0.37 -6.361,1.277 -9.276,2.679c-3.187,1.533 -6.085,3.653 -8.505,6.232c-2.5,2.664 -4.48,5.808 -5.792,9.219c-1.174,3.051 -1.809,6.305 -1.861,9.574c-0.088,5.595 1.556,11.173 4.716,15.795c1.23,1.799 2.68,3.447 4.312,4.891c1.72,1.523 3.64,2.82 5.698,3.841c2.288,1.136 4.745,1.929 7.267,2.339c2.754,0.447 5.58,0.435 8.328,-0.048c2.744,-0.483 5.361,-1.441 7.781,-2.8c0.568,-0.335 1.147,-0.167 1.447,0.421l8.762,17.196c0.3,0.588 0.095,1.153 -0.512,1.412c-2.573,1.069 -5.217,1.933 -7.944,2.532c-7.07,1.555 -14.49,1.396 -21.479,-0.496c-7.808,-2.113 -14.986,-6.375 -20.545,-12.255c-4.757,-5.032 -8.281,-11.194 -10.177,-17.855c-1.73,-6.076 -2.092,-12.523 -1.035,-18.752c0.802,-4.725 2.415,-9.307 4.757,-13.489c4.166,-7.438 10.617,-13.504 18.317,-17.17c3.164,-1.506 6.52,-2.606 9.962,-3.26c3.879,-0.738 7.863,-0.91 11.791,-0.507c4.366,0.448 8.655,1.608 12.651,3.425c4.397,1.998 8.426,4.787 11.845,8.199c3.57,3.564 6.46,7.795 8.482,12.416c1.469,3.357 2.482,6.91 2.987,10.54c0.253,1.818 0.363,3.643 0.379,5.477v4c-0.023,0.895 -0.069,1.774 -0.209,2.659c-0.279,1.759 -0.835,3.472 -1.644,5.058c-0.943,1.851 -2.228,3.525 -3.772,4.916c-1.544,1.39 -3.343,2.493 -5.283,3.237c-1.662,0.638 -3.424,1.013 -5.203,1.106c-4.775,0.25 -9.529,-1.575 -12.911,-4.956c-0.956,-0.956 -1.796,-2.026 -2.499,-3.18c-2.374,1.525 -5.199,2.409 -8.23,2.409c-8.422,0 -15.25,-6.828 -15.25,-15.25z" />
  </svg>
);

export function IconButton({ label, children, className = "", ...rest }: { label: string; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} {...rest}>{children}</button>;
}

/** What every screen may ask of the frame around it. */
export const ShellContext = createContext<{ menu: () => void; compose: (d?: Draft) => void }>({ menu() {}, compose() {} });
export const useShell = () => useContext(ShellContext);
/** Only shown where the folders do not fit beside the page. */
export const MenuButton = () => <IconButton label="Folders and addresses" className="menu-button" onClick={useShell().menu}><PanelLeft {...icon} /></IconButton>;

export const Problem = ({ error }: { error: unknown }) => (error ? <p className="problem" role="alert">{(error as Error).message}</p> : null);

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="empty"><h2>{title}</h2>{children && <p>{children}</p>}</div>
);

type Toast = { text: string; undo?: () => void };
const ToastContext = createContext<(t: Toast) => void>(() => {});
export const useToast = () => useContext(ToastContext);
export function Toasts({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback((t: Toast) => {
    clearTimeout(timer.current);
    setToast(t);
    timer.current = setTimeout(() => setToast(null), 7000);
  }, []);
  return (
    <ToastContext value={show}>
      {children}
      <div role="status" className="toasts">
        {toast && (
          <div className="toast">
            {toast.text}
            {toast.undo && <button type="button" onClick={() => { toast.undo!(); setToast(null); }}>Undo</button>}
          </div>
        )}
      </div>
    </ToastContext>
  );
}

/** Single-key shortcuts. Off while typing, while writing an email, or while a modifier is held. */
export function useKeys(keys: Record<string, () => void>) {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]") || at.closest("input:not([type=checkbox]), textarea, select")) return;
      const run = latest.current[e.key];
      if (run) e.preventDefault(), run();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);
}
