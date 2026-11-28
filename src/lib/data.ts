import { parse as parseYaml } from 'yaml'

// Site data single-sourced from the _data/ YAML files (verbatim, ?raw).
const loadYaml = <T>(path: string, files: Record<string, string>): T =>
  parseYaml(Object.entries(files).filter(([k]) => k.endsWith(path))[0][1]) as T

const headerFiles = import.meta.glob('../../_data/navigation_header.yml', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>
const footerFiles = import.meta.glob('../../_data/navigation_footer.yml', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>
const sidebarFiles = import.meta.glob('../../_data/navigation_sidebar.yml', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>
const socialFiles = import.meta.glob('../../_data/social_links.yml', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>
const newsYearsFiles = import.meta.glob('../../_data/news_years.yml', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>

export interface NavItem { label: string; url: string; external?: boolean }
export interface FooterColumn { title: string; links: NavItem[] }
export interface SocialLink { platform: string; url: string }
export interface SidebarSection {
  title: string
  match?: string
  match_list?: string[]
  items: SidebarItem[]
}
export interface SidebarItem {
  label?: string
  url?: string
  type?: 'link' | 'collection' | 'collapsible' | 'group' | 'years'
  collection?: string
  sort_field?: string
  sort_order?: string
  url_filter?: string
  first_child_label?: string
  children?: SidebarItem[]
  exclude_urls?: string[]
  exclude_url?: string
}

export const navigationHeader = loadYaml<NavItem[]>('navigation_header.yml', headerFiles)
export const navigationFooter = loadYaml<FooterColumn[]>('navigation_footer.yml', footerFiles)
export const navigationSidebar = loadYaml<{ sections: SidebarSection[] }>('navigation_sidebar.yml', sidebarFiles)
export const socialLinks = loadYaml<SocialLink[]>('social_links.yml', socialFiles)
export const newsYears = loadYaml<string[]>('news_years.yml', newsYearsFiles)

export const SITE = {
  title: 'CalConnect: The Calendaring and Scheduling Consortium',
  shortTitle: 'CalConnect',
  url: 'https://www.calconnect.org',
  description:
    'CalConnect is the standards development organization for vendors and users of collaboration systems and tools, in particular calendaring and scheduling.',
  logo: '/assets/images/logo-purple.svg',
  logoDark: '/assets/images/logo-white.svg',
  headerCta: { url: '/membership/membership-application/', label: 'Join CalConnect' },
  copyrightUrl: '/about/policies/copyright-and-licensing',
  googleAnalytics: 'G-TD2H4HZT10',
  schemaOrgLogo: 'https://www.calconnect.org/assets/images/logo-white.svg',
}

export const CATEGORIES = [
  'announcements',
  'press-releases',
  'the-world-of-calendaring',
  'general-information',
  'current-events',
  'member-news',
  'member-focus',
  'special-focus',
]

// Jekyll's `capitalize` filter: uppercase the first letter only.
export const categoryLabel = (cat: string): string =>
  cat.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())

// Per-word capitalization (Jekyll `split | capitalize` in the category layout).
export const categoryLabelWords = (cat: string): string =>
  cat.replace(/-/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase())
