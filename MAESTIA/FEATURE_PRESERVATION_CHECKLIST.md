# MAESTIA Feature-Preservation Checklist

Generated from the supplied baseline source; this is a preservation ledger, not a claim that every live integration is verified.

| Module | Evidence in source | Preservation status | Live verification |
|---|---|---|---|
| Home/dashboard | `home`, `Your progress`, `Continue learning` | Preserve existing behavior and routes | Not live-verified in this baseline |
| Study AI | `ai`, `Study AI`, `/api/ai/` | Preserve existing behavior and routes | Not live-verified in this baseline |
| Library/documents | `library`, `upload`, `reader`, `pdf` | Preserve existing behavior and routes | Not live-verified in this baseline |
| Notes | `notes`, `note` | Preserve existing behavior and routes | Not live-verified in this baseline |
| Practice/flashcards | `practice`, `flashcard`, `deck` | Preserve existing behavior and routes | Not live-verified in this baseline |
| Visual learning | `visual` | Preserve existing behavior and routes | Not live-verified in this baseline |
| Planner/calendar | `planner`, `calendar`, `reminder`, `weekly` | Preserve existing behavior and routes | Not live-verified in this baseline |
| Statistics/progress | `statistics`, `stats`, `SKBARS` | Preserve existing behavior and routes | Not live-verified in this baseline |
| Profile/account/settings | `profile`, `account`, `settings` | Preserve existing behavior and routes | Not live-verified in this baseline |
| Authentication | `/api/auth/`, `register`, `login`, `session` | Preserve existing behavior and routes | Not live-verified in this baseline |
| Legacy sync | `/api/sync/`, `syncCode` | Preserve existing behavior and routes | Not live-verified in this baseline |
| Smart Memory | `/api/memory/`, `MxEngine`, `memory_events` | Preserve existing behavior and routes | Not live-verified in this baseline |
| Bug reports/admin | `/api/bugs`, `/api/admin/` | Preserve existing behavior and routes | Not live-verified in this baseline |
| PWA/offline | `serviceWorker`, `skipper-reg`, `manifest` | Preserve existing behavior and routes | Not live-verified in this baseline |

## Route groups found in Worker

- `/api/admin/security-events`
- `/api/admin/stats`
- `/api/admin/users`

## D1 tables created or used by Worker

- `admin_actions`
- `bug_reports`
- `memory_changes`
- `memory_events`
- `memory_states`
- `reset_tokens`
- `security_events`
- `sessions`
- `syncs`
- `users`
