/**
 * DICHIARAZIONE LOCALE MINIMA di React, usata SOLO da `tsconfig.local.json` quando @types/react non è
 * installabile (sessione senza rete). Descrive il sottoinsieme di API che l'interfaccia usa. Il controllo
 * "vero" è `npm run typecheck` con @types/react installato (CI): quello ha la precedenza e questo file
 * non viene letto da `tsconfig.json`.
 */
declare namespace React {
  type Key = string | number;
  type ReactNode = ReactElement | string | number | boolean | null | undefined | ReactNode[];
  interface ReactElement { type: unknown; props: unknown; key: Key | null }
  type FC<P = object> = (props: P) => ReactNode;
  type Dispatch<A> = (value: A) => void;
  type SetStateAction<S> = S | ((prev: S) => S);
  interface RefObject<T> { current: T | null }
  interface SyntheticEvent<T = Element> { currentTarget: T; target: EventTarget; preventDefault(): void; stopPropagation(): void }
  interface ChangeEvent<T = Element> extends SyntheticEvent<T> { currentTarget: T }
  interface MouseEvent<T = Element> extends SyntheticEvent<T> { shiftKey: boolean; clientX: number; clientY: number }
  interface KeyboardEvent<T = Element> extends SyntheticEvent<T> { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }
  interface DragEvent<T = Element> extends SyntheticEvent<T> { dataTransfer: DataTransfer }
  interface PointerEvent<T = Element> extends MouseEvent<T> { pointerId: number }
  type EventHandler<E> = (event: E) => void;
  interface DOMAttributes<T> {
    children?: ReactNode;
    onClick?: EventHandler<MouseEvent<T>>;
    onPointerDown?: EventHandler<PointerEvent<T>>;
    onPointerMove?: EventHandler<PointerEvent<T>>;
    onPointerUp?: EventHandler<PointerEvent<T>>;
    onChange?: EventHandler<ChangeEvent<T>>;
    onInput?: EventHandler<ChangeEvent<T>>;
    onKeyDown?: EventHandler<KeyboardEvent<T>>;
    onFocus?: EventHandler<SyntheticEvent<T>>;
    onBlur?: EventHandler<SyntheticEvent<T>>;
    onDragOver?: EventHandler<DragEvent<T>>;
    onDrop?: EventHandler<DragEvent<T>>;
    onSubmit?: EventHandler<SyntheticEvent<T>>;
    onClose?: EventHandler<SyntheticEvent<T>>;
  }
  interface HTMLAttributes<T> extends DOMAttributes<T> {
    key?: Key;
    ref?: RefObject<T>;
    id?: string;
    className?: string;
    style?: Record<string, string | number>;
    title?: string;
    role?: string;
    tabIndex?: number;
    hidden?: boolean;
    htmlFor?: string;
    'aria-label'?: string;
    'aria-pressed'?: boolean;
    'aria-selected'?: boolean;
    'aria-live'?: 'polite' | 'assertive' | 'off';
    'aria-busy'?: boolean;
    'aria-expanded'?: boolean;
    'data-testid'?: string;
    'data-theme'?: string;
    dangerouslySetInnerHTML?: { __html: string };
  }
  interface InputHTMLAttributes<T> extends HTMLAttributes<T> {
    type?: string;
    value?: string | number;
    checked?: boolean;
    min?: number | string;
    max?: number | string;
    step?: number | string;
    disabled?: boolean;
    placeholder?: string;
    accept?: string;
    maxLength?: number;
    name?: string;
    multiple?: boolean;
    ref?: RefObject<T> | ((el: T | null) => void);
  }
  interface ButtonHTMLAttributes<T> extends HTMLAttributes<T> { disabled?: boolean; type?: 'button' | 'submit'; ref?: RefObject<T> }
  interface CanvasHTMLAttributes<T> extends HTMLAttributes<T> { ref?: RefObject<T> | ((el: T | null) => void) }
  interface SelectHTMLAttributes<T> extends HTMLAttributes<T> { value?: string | number; disabled?: boolean }
  interface OptionHTMLAttributes<T> extends HTMLAttributes<T> { value?: string | number; disabled?: boolean }
  interface TextareaHTMLAttributes<T> extends HTMLAttributes<T> { value?: string; rows?: number; disabled?: boolean; maxLength?: number }
  interface DialogHTMLAttributes<T> extends HTMLAttributes<T> { open?: boolean; ref?: RefObject<T> | ((el: T | null) => void) }
  interface SVGAttributes<T> extends HTMLAttributes<T> {
    viewBox?: string; d?: string; fill?: string; fillRule?: string; width?: number | string; height?: number | string;
    x?: number | string; y?: number | string; x1?: number | string; y1?: number | string; x2?: number | string; y2?: number | string;
    stroke?: string; strokeWidth?: number | string; xmlns?: string;
    cx?: number | string; cy?: number | string; r?: number | string; rx?: number | string; ry?: number | string;
    transform?: string; strokeDasharray?: string; preserveAspectRatio?: string;
    opacity?: number | string; fillOpacity?: number | string; vectorEffect?: string; overflow?: string;
  }
  function useState<S>(initial: S | (() => S)): [S, Dispatch<SetStateAction<S>>];
  function useEffect(fn: () => void | (() => void), deps?: readonly unknown[]): void;
  function useLayoutEffect(fn: () => void | (() => void), deps?: readonly unknown[]): void;
  function useRef<T>(initial: T): { current: T };
  function useRef<T>(initial: T | null): RefObject<T>;
  function useMemo<T>(fn: () => T, deps: readonly unknown[]): T;
  function useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T;
  function useSyncExternalStore<T>(subscribe: (cb: () => void) => () => void, getSnapshot: () => T): T;
  function useId(): string;
  function createElement(type: unknown, props?: unknown, ...children: unknown[]): ReactElement;
  const StrictMode: ((props: { children?: ReactNode }) => ReactElement | null);
  const Fragment: ((props: { children?: ReactNode }) => ReactElement | null);
}

declare module 'react' {
  export = React;
}

declare module 'react-dom/client' {
  export function createRoot(el: Element): { render(node: React.ReactNode): void; unmount(): void };
}

declare module 'react/jsx-runtime' {
  export const jsx: (type: unknown, props: unknown, key?: unknown) => React.ReactElement;
  export const jsxs: (type: unknown, props: unknown, key?: unknown) => React.ReactElement;
  export const Fragment: unique symbol;
  export namespace JSX {
    type Element = React.ReactElement;
    interface ElementChildrenAttribute { children: unknown }
    interface IntrinsicAttributes { key?: React.Key }
    interface IntrinsicElements {
      div: React.HTMLAttributes<HTMLDivElement>;
      span: React.HTMLAttributes<HTMLSpanElement>;
      p: React.HTMLAttributes<HTMLParagraphElement>;
      h1: React.HTMLAttributes<HTMLHeadingElement>;
      h2: React.HTMLAttributes<HTMLHeadingElement>;
      h3: React.HTMLAttributes<HTMLHeadingElement>;
      ul: React.HTMLAttributes<HTMLUListElement>;
      ol: React.HTMLAttributes<HTMLOListElement>;
      li: React.HTMLAttributes<HTMLLIElement>;
      small: React.HTMLAttributes<HTMLElement>;
      code: React.HTMLAttributes<HTMLElement>;
      pre: React.HTMLAttributes<HTMLPreElement>;
      details: React.HTMLAttributes<HTMLDetailsElement> & { open?: boolean };
      summary: React.HTMLAttributes<HTMLElement>;
      a: React.HTMLAttributes<HTMLAnchorElement>;
      table: React.HTMLAttributes<HTMLTableElement>;
      strong: React.HTMLAttributes<HTMLElement>;
      header: React.HTMLAttributes<HTMLElement>;
      main: React.HTMLAttributes<HTMLElement>;
      section: React.HTMLAttributes<HTMLElement>;
      aside: React.HTMLAttributes<HTMLElement>;
      nav: React.HTMLAttributes<HTMLElement>;
      footer: React.HTMLAttributes<HTMLElement>;
      label: React.HTMLAttributes<HTMLLabelElement>;
      fieldset: React.HTMLAttributes<HTMLFieldSetElement>;
      legend: React.HTMLAttributes<HTMLLegendElement>;
      button: React.ButtonHTMLAttributes<HTMLButtonElement>;
      input: React.InputHTMLAttributes<HTMLInputElement>;
      select: React.SelectHTMLAttributes<HTMLSelectElement>;
      option: React.OptionHTMLAttributes<HTMLOptionElement>;
      textarea: React.TextareaHTMLAttributes<HTMLTextAreaElement>;
      canvas: React.CanvasHTMLAttributes<HTMLCanvasElement>;
      dialog: React.DialogHTMLAttributes<HTMLDialogElement>;
      svg: React.SVGAttributes<SVGSVGElement>;
      path: React.SVGAttributes<SVGPathElement>;
      line: React.SVGAttributes<SVGLineElement>;
      rect: React.SVGAttributes<SVGRectElement>;
      circle: React.SVGAttributes<SVGCircleElement>;
      title: React.SVGAttributes<SVGElement>;
      g: React.SVGAttributes<SVGGElement>;
      text: React.SVGAttributes<SVGTextElement>;
    }
  }
}
