'use client'

import { useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { LayoutDashboard, Users, Tag, Radio, Megaphone, MessageSquare, Ticket, QrCode, Gift, Stamp, Settings, LogOut, Plug, CalendarCheck, Bot, Inbox } from 'lucide-react'
import { cn } from '@/lib/utils'
import { TenantSwitcher } from '@/components/dashboard/tenant-switcher'
import { useBookingAvailability } from '@/hooks/use-booking-availability'
import { useInboxNav, type InboxNav } from '@/hooks/use-inbox'

type NavBadge = { count: number; label: string; testId: string }

function NavLink({ href, label, icon: Icon, isActive, onClick, badge }: {
  href: string
  label: string
  icon: React.ComponentType<{ className?: string }>
  isActive: boolean
  onClick: () => void
  badge?: NavBadge
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={cn(
        'flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors mb-1',
        isActive
          ? 'bg-sidebar-accent text-white border-l-2 border-sidebar-primary'
          : 'text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-white'
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      {label}
      {badge ? (
        <span data-testid={badge.testId} aria-label={badge.label}
          className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-sidebar-primary px-1.5 text-[11px] font-semibold text-sidebar-primary-foreground">
          {badge.count > 99 ? '99+' : badge.count}
        </span>
      ) : null}
    </Link>
  )
}

/** Pure — extracted so the wiring of a new secondary nav entry (e.g.
 * INT-001 WI-9's `integrations` item) is unit-testable without rendering
 * `Sidebar` itself, which owns real `useState`/`usePathname` and can't be
 * exercised via a plain function call in this repo's jsdom-free test setup. */
/** CAMP-016: Settings has one URL per group, so its item stays active under /dashboard/setup/<group>. */
const NESTED_NAV_HREFS = new Set(['/dashboard/setup'])

export function isNavItemActive(pathname: string, href: string): boolean {
  return pathname === href || (NESTED_NAV_HREFS.has(href) && pathname.startsWith(`${href}/`))
}

/** BOOK-001: the Bookings entry, exported so its wiring is unit-testable. */
export function bookingsNavItem(t: (key: string) => string) {
  return { label: t('bookings'), href: '/dashboard/bookings', icon: CalendarCheck }
}

/**
 * BOOK-013 S5 (AC-15): no Bookings entry while the restaurant's booking mode
 * is off. Until the mode is known the entry shows (most tenants book), so it
 * never flickers in; a direct link still lands on "Bookings are off".
 */
export function bookingsNavFor(t: (key: string) => string, mode: string | null) {
  return mode === 'off' ? [] : [bookingsNavItem(t)]
}

/** AGENT-001: the AI agent conversation log entry, exported so its wiring is unit-testable. */
export function agentNavItem(t: (key: string) => string) {
  return { label: t('agent'), href: '/dashboard/agent', icon: Bot }
}

/**
 * INBOX-001 W2 AC-5: the Inbox entry and its unread badge (this restaurant's
 * total; no badge at zero or when the inbox is unavailable to this user).
 * W2d (spec O7): no entry at all while the restaurant's inbox is switched off.
 */
export function inboxNavItems(t: (key: string, vars?: Record<string, number>) => string, nav: InboxNav) {
  return nav.visible ? [inboxNavItem(t, nav.unread)] : []
}

export function inboxNavItem(t: (key: string, vars?: Record<string, number>) => string, unread: number | null) {
  return {
    label: t('inbox'),
    href: '/dashboard/inbox',
    icon: Inbox,
    badge: unread && unread > 0 ? { count: unread, label: t('inboxUnread', { count: unread }), testId: 'nav-inbox-unread' } : undefined,
  }
}

export function secondaryNavItems(t: (key: string) => string) {
  return [
    { label: t('qrSetup'), href: '/dashboard/setup', icon: Settings },
    { label: t('integrations'), href: '/dashboard/integrations', icon: Plug },
  ]
}

function HamburgerButton({ onToggle }: { onToggle: () => void }) {
  return (
    <button
      className="lg:hidden fixed top-4 left-4 z-50 p-2 rounded-md bg-sidebar text-sidebar-foreground"
      onClick={onToggle}
      aria-label="Toggle menu"
    >
      <span className="block w-5 h-0.5 bg-current mb-1" />
      <span className="block w-5 h-0.5 bg-current mb-1" />
      <span className="block w-5 h-0.5 bg-current" />
    </button>
  )
}

export function Sidebar() {
  const pathname = usePathname()
  const [mobileOpen, setMobileOpen] = useState(false)
  const closeMobile = () => setMobileOpen(false)
  const t = useTranslations('nav')
  const tt = useTranslations('tags')
  const bookingMode = useBookingAvailability()?.mode ?? null
  const inboxNav = useInboxNav()

  const navItems: Array<{ label: string; href: string; icon: React.ComponentType<{ className?: string }>; badge?: NavBadge }> = [
    { label: t('overview'), href: '/dashboard', icon: LayoutDashboard },
    { label: t('members'), href: '/dashboard/members', icon: Users },
    { label: tt('title'), href: '/dashboard/tags', icon: Tag },
    ...inboxNavItems(t, inboxNav),
    { label: t('liveFeed'), href: '/dashboard/feed', icon: Radio },
    { label: t('campaigns'), href: '/dashboard/campaigns', icon: Megaphone },
    ...bookingsNavFor(t, bookingMode),
    agentNavItem(t),
    { label: t('stampCampaigns'), href: '/dashboard/campaigns/stamps', icon: Stamp },
    { label: t('waTemplates'), href: '/dashboard/wa-templates', icon: MessageSquare },
    { label: t('coupons'), href: '/dashboard/coupons', icon: Ticket },
    { label: t('scan'), href: '/dashboard/scan', icon: QrCode },
    { label: t('rewards'), href: '/dashboard/rewards', icon: Gift },
  ]

  const secondaryItems = secondaryNavItems(t)

  return (
    <>
      <HamburgerButton onToggle={() => setMobileOpen(!mobileOpen)} />

      {mobileOpen && (
        <div
          className="lg:hidden fixed inset-0 bg-black/50 z-40"
          onClick={closeMobile}
        />
      )}

      <aside className={cn(
        'bg-sidebar text-sidebar-foreground flex flex-col shrink-0 transition-all duration-200 z-40',
        'hidden lg:flex lg:w-60',
        mobileOpen && 'fixed inset-y-0 left-0 flex w-60'
      )}>
        <div className="p-6 space-y-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-white">OhMyClient</h2>
            <p className="text-xs text-sidebar-foreground/50 mt-1">{t('brandSubtitle')}</p>
          </div>
          <TenantSwitcher />
        </div>
        <nav className="flex-1 px-3">
          {navItems.map((item) => (
            <NavLink
              key={item.href}
              href={item.href}
              label={item.label}
              icon={item.icon}
              isActive={isNavItemActive(pathname, item.href)}
              onClick={closeMobile}
              badge={item.badge}
            />
          ))}
          <div className="my-4 border-t border-sidebar-border" />
          {secondaryItems.map((item) => (
            <NavLink
              key={item.href}
              href={item.href}
              label={item.label}
              icon={item.icon}
              isActive={isNavItemActive(pathname, item.href)}
              onClick={closeMobile}
            />
          ))}
        </nav>
        <div className="p-3 border-t border-sidebar-border">
          <button
            onClick={() => {
              document.cookie = 'x-tenant-id=;path=/;max-age=0'
              window.location.href = '/login'
            }}
            className="flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-white transition-colors w-full"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            {t('logout')}
          </button>
        </div>
      </aside>
    </>
  )
}
