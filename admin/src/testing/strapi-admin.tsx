// Stands in for `@strapi/strapi/admin`, which only exists inside a running Strapi app.
import { Modal } from '@strapi/design-system';
import { vi } from 'vitest';

export const get = vi.fn<(url: string) => Promise<{ data: unknown }>>();
export const post = vi.fn<(url: string, body: unknown) => Promise<{ data: unknown }>>();
export const del = vi.fn<(url: string) => Promise<unknown>>();
export const toggleNotification = vi.fn();

const client = { get, post, del };
export const useFetchClient = () => client;
export const useNotification = () => ({ toggleNotification });

interface WithChildren {
  children?: React.ReactNode;
}

export const Page = {
  Loading: ({ children }: WithChildren) => <p>{children}</p>,
  Error: ({ content, action }: { content?: string; action?: React.ReactNode }) => (
    <div role="alert">
      {content}
      {action}
    </div>
  ),
  Main: ({ children }: WithChildren) => (
    <main tabIndex={-1} aria-labelledby="main-content-title">
      {children}
    </main>
  ),
  Title: () => null,
  Protect: ({ permissions, children }: WithChildren & { permissions: { action: string }[] }) => (
    <div data-testid={permissions.map(({ action }) => action).join(',')}>{children}</div>
  ),
};

export const Layouts = {
  Header: ({ id, title }: { id: string; title: string }) => <h1 id={id}>{title}</h1>,
  Content: ({ children }: WithChildren) => <div>{children}</div>,
};

export const UnsavedChangesModal = Modal.Root;
