// Provisional shape: Task 2 replaces this file wholesale with the real file-backed class.
export interface PluginStore {
  read<T>(name: string, fallback: T): T
  write(name: string, value: unknown): void
}
