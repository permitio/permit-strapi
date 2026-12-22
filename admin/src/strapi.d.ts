// Strapi injects the admin API and the router into the running app. These declarations cover the
// parts this plugin uses, as they are in Strapi 5.67.
declare module '@strapi/strapi/admin' {
  interface Permission {
    action: string;
    subject?: string | null;
  }

  export const Page: {
    Loading: React.ComponentType<{ children?: React.ReactNode }>;
    Error: React.ComponentType<{ content?: string; action?: React.ReactNode }>;
    Main: React.ComponentType<{ children: React.ReactNode }>;
    Title: React.ComponentType<{ children: string }>;
    Protect: React.ComponentType<{ permissions: Permission[]; children: React.ReactNode }>;
  };
  export const Layouts: {
    /** `Page.Main` takes its name from the element with the ID `main-content-title`. */
    Header: React.ComponentType<{ id: string; title: string; subtitle?: React.ReactNode }>;
    Content: React.ComponentType<{ children: React.ReactNode }>;
  };
  export const UnsavedChangesModal: React.ComponentType<{
    open: boolean;
    onOpenChange: (open: boolean) => void;
    hasUnsavedChanges?: boolean;
    children: React.ReactNode;
  }>;
  export function useFetchClient(): {
    get<T>(url: string): Promise<{ data: T }>;
    post<T>(url: string, body: unknown): Promise<{ data: T }>;
    del(url: string): Promise<unknown>;
  };
  export function useNotification(): {
    toggleNotification(options: { type: 'danger' | 'success'; message: string }): void;
  };
}

declare module 'react-router-dom' {
  interface Location {
    pathname: string;
  }
  type Blocker =
    | { state: 'unblocked' }
    | { state: 'blocked' | 'proceeding'; proceed: () => void; reset: () => void };

  export function useBlocker(
    shouldBlock: (args: { currentLocation: Location; nextLocation: Location }) => boolean,
  ): Blocker;
}
