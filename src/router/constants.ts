export const ROUTER_ROOT_FIELDS = [
  'name',
  'routes',
  'notFound',
  'forbidden',
  'errorBoundary',
  'head',
  'meta',
] as const;

export const ROUTER_ROUTE_FIELDS = [
  'path',
  'to',
  'name',
  'inputs',
  'guard',
  'redirect',
  'layout',
  'outlet',
  'children',
  'titleKey',
  'head',
  'keepAlive',
  'transition',
  'requirements',
  'errorBoundary',
  'meta',
] as const;

export const HEAD_FIELDS = [
  'title',
  'description',
  'canonical',
  'robots',
  'openGraph',
  'twitter',
  'jsonLd',
  'lang',
  'dir',
] as const;

export const HEAD_SCALAR_FIELDS = [
  'title',
  'description',
  'canonical',
  'robots',
  'jsonLd',
  'lang',
  'dir',
] as const;

export const DOCUMENT_HEAD_ANCHOR_FIELDS = [
  'title',
  'description',
  'canonical',
  'robots',
  'openGraph',
  'twitter',
  'jsonLd',
] as const;

export const HEAD_ROBOTS = [
  'index,follow',
  'noindex,follow',
  'index,nofollow',
  'noindex,nofollow',
] as const;

export const OPEN_GRAPH_FIELDS = [
  'title',
  'description',
  'type',
  'image',
  'url',
  'siteName',
  'locale',
] as const;

export const TWITTER_FIELDS = ['card', 'title', 'description', 'image', 'site'] as const;

export const OPEN_GRAPH_TYPES = ['website', 'article', 'product', 'profile'] as const;
export const TWITTER_CARDS = ['summary', 'summary_large_image'] as const;

export const TRANSITION_TOKENS = [
  'none',
  'fade',
  'slide-left',
  'slide-right',
  'slide-up',
  'slide-down',
  'zoom',
] as const;

export const TRANSITION_NAMES = [
  'fade',
  'slide-left',
  'slide-right',
  'slide-up',
  'slide-down',
  'zoom',
] as const;

export const TRANSITION_EASINGS = ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out'] as const;
export const REDUCED_MOTION_VALUES = ['disable', 'ignore'] as const;
export const PRELOAD_VALUES = ['ssr', 'client', 'both'] as const;
export const KEEP_ALIVE_EVICT = ['lru', 'fifo'] as const;
export const KEEP_ALIVE_SCOPE = ['route', 'outlet'] as const;

export const TRANSITION_DEFAULT_DURATION = 200;
export const TRANSITION_DEFAULT_EASING = 'ease';
export const TRANSITION_DEFAULT_REDUCED_MOTION = 'disable';
export const TRANSITION_MIN_DURATION = 50;
export const TRANSITION_MAX_DURATION = 2000;

export const KEEP_ALIVE_DEFAULT_MAX = 1;
export const KEEP_ALIVE_MIN_MAX = 1;
export const KEEP_ALIVE_MAX_MAX = 50;

export const GUARD_DEFAULT_TIMEOUT_MS = 10000;
export const GUARD_MIN_TIMEOUT_MS = 100;
export const GUARD_MAX_TIMEOUT_MS = 60000;
export const ROUTER_MAX_REDIRECTS = 5;
export const JSON_LD_MAX_BYTES = 32768;
export const ROUTE_META_MAX_KEYS = 64;
export const ROUTE_META_MAX_STRING = 1024;

export const COMPONENT_TYPE_RE = /^[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)+$/;
export const DOCUMENT_NAME_RE = /^[a-z][a-z0-9-]*$/;
export const ROUTE_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const SLOT_NAME_RE = /^[a-z][a-zA-Z0-9_-]*$/;
export const DATASOURCE_KEY_RE = /^[a-z][a-zA-Z0-9]*$/;
export const ASYNC_GUARD_KEY_RE = /^[a-z][a-zA-Z0-9._-]*$/;
export const ROOT_PATH_RE =
  /^\/(?:(?:[A-Za-z0-9._~-]+|:[A-Za-z_][A-Za-z0-9_]*)(?:\/(?:[A-Za-z0-9._~-]+|:[A-Za-z_][A-Za-z0-9_]*))*)?(?:\/\*)?$/;
export const CHILD_PATH_RE =
  /^(?:(?:[A-Za-z0-9._~-]+|:[A-Za-z_][A-Za-z0-9_]*)(?:\/(?:[A-Za-z0-9._~-]+|:[A-Za-z_][A-Za-z0-9_]*))*(?:\/\*)?)?$/;
export const HEAD_KEY_RE = /^[a-z0-9_]+(?:\.[a-z0-9_]+)+$/;
export const CANONICAL_URL_RE = /^(?:https?:\/\/[^\s#]+|\/[^\s#]*)$/;
export const ABS_URL_RE = /^https?:\/\/[^\s#]+$/;
export const OPEN_GRAPH_LOCALE_RE = /^[a-z]{2}(?:-[A-Z]{2})?$/;
export const TWITTER_SITE_RE = /^@[A-Za-z0-9_]{1,30}$/;
export const LANG_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

export const GUARD_REQUEST_IDLE = 'idle';
