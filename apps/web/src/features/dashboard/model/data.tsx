import {
  CURRENT_USER,
  TEAM_MEMBERS as team_members_all,
} from "@/lib/workspace/team"

export type TeamMember = {
  src: string
  name: string
  initials: string
}

// Who else is in the workspace right now: three teammates, never the
// signed-in user, who is in the account menu.
export const TEAM_MEMBERS: TeamMember[] = team_members_all
  .filter((member) => member.id !== CURRENT_USER.id)
  .slice(0, 3)
  .map((member) => ({
    src: member.avatarSrc,
    name: member.name,
    initials: member.initials,
  }))

export const TEAM_EXTRA_COUNT = 8
