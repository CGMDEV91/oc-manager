import { api } from './api'
import type { Target } from './store'

export type BundleItem = { id: number; kind: 'agent' | 'skill'; key: string; title: string; general: boolean; enabled: boolean; description: string }
export type BundleProjectStatus = 'ok' | 'missing' | 'conflict'
export type BundleProject = {
  id: number; path: string; full: string; windows: string | null; status: BundleProjectStatus; problems: string[]; files: string[]
}
export type Bundle = {
  id: number; name: string; description: string; scope: 'global' | 'projects'; targets: Target[]; installed: boolean
  agents: BundleItem[]; skills: BundleItem[]; projects: BundleProject[]
}
export type BundleList = { bundles: Bundle[]; projects_folder: string | null; sync_error: string | null }
export type BundleInput = { name: string; description: string; scope: Bundle['scope']; targets: Target[]; items: number[] }
/** What adding a project would write, and the files in the way. */
export type ProjectPlan = { path: string; full: string; windows: string | null; files: string[]; conflicts: string[]; git: boolean }
export type FolderListing = { path: string; full: string; windows: string | null; parent: string | null; git: boolean; dirs: { name: string; path: string; git: boolean }[] }

export const loadBundles = () => api<BundleList>('/bundles')
export const saveBundle = (input: BundleInput, id?: number) => api<BundleList>(id ? `/bundles/${id}` : '/bundles', id ? 'PUT' : 'POST', input)
export const setInstalled = (id: number, on: boolean) => api<BundleList>(`/bundles/${id}/${on ? 'install' : 'uninstall'}`, 'POST')
export const deleteBundle = (id: number, removeItems: boolean) => api<BundleList>(`/bundles/${id}${removeItems ? '?remove_items=true' : ''}`, 'DELETE')
export const previewProject = (id: number, path: string) => api<ProjectPlan>(`/bundles/${id}/projects/preview`, 'POST', { path })
export const addProject = (id: number, path: string) => api<BundleList>(`/bundles/${id}/projects`, 'POST', { path, confirm: true })
export const removeProject = (id: number, project: number) => api<BundleList>(`/bundles/${id}/projects/${project}`, 'DELETE')
export const browse = (path: string) => api<FolderListing>(`/bundles/browse?path=${encodeURIComponent(path)}`)
