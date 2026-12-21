// Strapi injects the admin API into the running app.
declare module '@strapi/strapi/admin' {
  export const Page: { Loading: React.ComponentType };
  export function useFetchClient(): {
    get<T>(url: string): Promise<{ data: T }>;
    post<T>(url: string, body: unknown): Promise<{ data: T }>;
    del(url: string): Promise<unknown>;
  };
  export function useNotification(): {
    toggleNotification(options: { type: 'danger' | 'success'; message: string }): void;
  };
}
