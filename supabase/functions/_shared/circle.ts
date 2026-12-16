// Invites paying buyers to the Circle community and puts everyone from the current run in one cohort.
// Each run is one cohort: the October 2026 run was Cohort 1, the January 2027 run is Cohort 2.
// A cohort is a space group ("Cohort N") set up by hand in the Circle admin, with the run's course, Weekly Feedback,
// Introduce Yourself and Announcements spaces, plus a matching member tag. CIRCLE_COHORT below holds their ids.
// Circle emails the buyer an invite to set a password and join. Split-plan buyers get in after their 1st payment,
// same as full-pay.
//
// The weekly-feedback function uses the rest of this file to open the current cohort's Weekly Feedback space
// for posting for 48 hours each Saturday.
//
// Secrets (Supabase dashboard → Edge Functions → Secrets). Until CIRCLE_API_TOKEN is set, buyers just aren't invited:
//   CIRCLE_API_TOKEN          Circle → Developers → Tokens, type "Admin v2" (needs the Business plan or above)
//   CIRCLE_SPACE_IDS          optional, comma-separated extra spaces every buyer joins, on top of SHARED_SPACE_IDS
//   CIRCLE_MEMBER_TAG_IDS     optional, comma-separated member tags every buyer gets

import { rest } from "./db.ts";

const API = "https://app.circle.so/api/admin/v2";

// Articulation Bootcamp, January 2027 run. For the next run, bump COHORT and update CIRCLE_COHORT below.
// Every buyer in this run joins this cohort
const COHORT = 2;
// When this run opened for sales: a cohort row made before this belongs to an earlier run
const RUN_OPENED = Date.UTC(2026, 11, 1);
const COURSE_START = Date.UTC(2027, 0, 4); // Monday Jan 4
const WEEKS = 6;
// This run's cohort in Circle (Cohort 2 · Jan 2027). Made by hand in the Circle admin, so for the next run
// set up its space group, spaces and tag there first, then put their ids here.
const CIRCLE_COHORT = {
  groupId: 1272039,
  weeklyFeedbackSpaceId: 2988725,
  // Articulation Bootcamp - Cohort 2 (course), Weekly Feedback, Introduce Yourself, Announcements
  spaceIds: [2988724, 2988725, 2988726, 2990232],
  tagId: 324542,
};
// Spaces every buyer joins, whatever their cohort: Live Sessions
const SHARED_SPACE_IDS = [2874719];

const HOUR = 3600_000;
const DAY = 24 * HOUR;
// "Midnight" here means midnight in the world's earliest time zone (UTC+14, Kiribati), so windows open
// before anyone, anywhere, has reached that day
const EARLIEST_ZONE_OFFSET = 14 * HOUR;
const POSTING_HOURS = 48;

// The week whose Saturday posting window is open at `now`, or null between windows
export function openWeek(now = Date.now()): number | null {
  for (let week = 1; week <= WEEKS; week++) {
    const saturday = COURSE_START + (5 + 7 * (week - 1)) * DAY;
    const opens = saturday - EARLIEST_ZONE_OFFSET;
    if (now >= opens && now < opens + POSTING_HOURS * HOUR) return week;
  }
  return null;
}

function ids(name: string): number[] {
  return (Deno.env.get(name) || "").split(",").map((s) => Number(s.trim())).filter((n) => n > 0);
}

function token(): string | undefined {
  return Deno.env.get("CIRCLE_API_TOKEN");
}

// A GET or DELETE that 404s returns null ("not there" / "already gone"); any other failure throws
async function circle(path: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json", ...init.headers },
  });
  if (res.status === 404 && ["GET", "DELETE"].includes(init.method || "GET")) return null;
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`Circle ${init.method || "GET"} ${path.split("?")[0]} ${res.status}: ${JSON.stringify(body)}`);
  return body;
}

function doc(...paragraphs: string[]) {
  return {
    body: {
      type: "doc",
      content: paragraphs.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
    },
  };
}

async function createPost(spaceId: number, name: string, paragraphs: string[], pinned: boolean): Promise<number> {
  const res = await circle("/posts", {
    method: "POST",
    body: JSON.stringify({ space_id: spaceId, name, status: "published", is_pinned: pinned, tiptap_body: doc(...paragraphs) }),
  });
  return res.post?.id ?? res.id;
}

async function isMember(email: string): Promise<boolean> {
  return (await circle(`/community_members/search?email=${encodeURIComponent(email)}`)) !== null;
}

async function inSpace(email: string, spaceId: number): Promise<boolean> {
  return (await circle(`/space_member?email=${encodeURIComponent(email)}&space_id=${spaceId}`)) !== null;
}

async function addToSpace(email: string, spaceId: number): Promise<void> {
  if (await inSpace(email, spaceId)) return;
  await circle("/space_members", { method: "POST", body: JSON.stringify({ email, space_id: spaceId }) });
}

async function addToGroup(email: string, groupId: number): Promise<void> {
  const q = `email=${encodeURIComponent(email)}&space_group_id=${groupId}`;
  if ((await circle(`/space_group_member?${q}`)) !== null) return;
  await circle("/space_group_members", { method: "POST", body: JSON.stringify({ email, space_group_id: groupId }) });
}

// Puts a member in the cohort's group, its spaces, and its tag
async function addToCohort(email: string): Promise<void> {
  await addToGroup(email, CIRCLE_COHORT.groupId);
  for (const id of CIRCLE_COHORT.spaceIds) await addToSpace(email, id);
  await tag(email, CIRCLE_COHORT.tagId);
}

async function tag(email: string, tagId: number): Promise<void> {
  const res = await fetch(`${API}/tagged_members`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ user_email: email, member_tag_id: tagId }),
  });
  // 422 is Circle refusing a tag the member already has
  if (!res.ok && res.status !== 422) throw new Error(`Circle tag ${res.status}: ${await res.text()}`);
}

// Puts a paid order in this run's cohort and returns its number; an order that already has one keeps it
async function assignCohort(orderId: string): Promise<number> {
  const [order] = await rest(`checkout_orders?id=eq.${orderId}&select=cohort`, { method: "GET" });
  if (order?.cohort) return order.cohort;
  // Make the cohort's row the first time anyone lands in it
  await rest("circle_cohorts?on_conflict=number", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
    body: JSON.stringify({ number: COHORT }),
  });
  // Safety check: if the October run was ever split into more than one cohort, its "Cohort 2" already holds this
  // number, and this run must not be put into it
  const [row] = await rest(`circle_cohorts?number=eq.${COHORT}&select=created_at`, { method: "GET" });
  if (new Date(row.created_at).getTime() < RUN_OPENED) {
    throw new Error(`cohort ${COHORT} belongs to an earlier run; pick an unused COHORT number in circle.ts`);
  }
  await rest(`checkout_orders?id=eq.${orderId}&cohort=is.null`, {
    method: "PATCH",
    body: JSON.stringify({ cohort: COHORT }),
  });
  return COHORT;
}

export async function addToCircle(order: { id: string; name: string; email: string }): Promise<void> {
  if (!token()) return;

  await assignCohort(order.id);
  // Record the Weekly Feedback space on the cohort's row, so the weekly-feedback function knows which space to open
  await rest(`circle_cohorts?number=eq.${COHORT}&circle_space_id=is.null`, {
    method: "PATCH",
    body: JSON.stringify({
      circle_group_id: CIRCLE_COHORT.groupId,
      circle_space_id: CIRCLE_COHORT.weeklyFeedbackSpaceId,
      circle_tag_id: CIRCLE_COHORT.tagId,
    }),
  });
  const sharedSpaceIds = [...new Set([...SHARED_SPACE_IDS, ...ids("CIRCLE_SPACE_IDS")])];
  const sharedTagIds = ids("CIRCLE_MEMBER_TAG_IDS");

  if (await isMember(order.email)) {
    // Already in the community (an earlier attempt got partway, or they joined before buying, or they're from Cohort 1)
    for (const id of sharedSpaceIds) await addToSpace(order.email, id);
    for (const id of sharedTagIds) await tag(order.email, id);
    await addToCohort(order.email);
  } else {
    const res = await fetch(`${API}/community_members`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: order.email,
        name: order.name.trim(),
        skip_invitation: false,
        space_group_ids: [CIRCLE_COHORT.groupId],
        space_ids: [...sharedSpaceIds, ...CIRCLE_COHORT.spaceIds],
        member_tag_ids: [...sharedTagIds, CIRCLE_COHORT.tagId],
      }),
    });
    if (!res.ok) throw new Error(`Circle invite ${res.status}: ${await res.text()}`);
  }

  await rest(`checkout_orders?id=eq.${order.id}`, {
    method: "PATCH",
    body: JSON.stringify({ circle_synced_at: new Date().toISOString() }),
  });
}

// Brings this run's Weekly Feedback space in line with the schedule: open (with that week's pinned post) during a
// Saturday window, closed otherwise. Safe to run as often as you like; spaces already right are skipped.
export async function syncPostingWindows(now = Date.now()): Promise<string[]> {
  if (!token()) return [];
  const week = openWeek(now);
  const cohorts = await rest(
    `circle_cohorts?number=eq.${COHORT}&circle_space_id=not.is.null&select=number,circle_space_id,posting_week,weekly_post_id`,
    { method: "GET" },
  );
  const done: string[] = [];

  for (const c of cohorts) {
    if (c.posting_week === week) continue;

    if (week === null) {
      await circle(`/spaces/${c.circle_space_id}`, { method: "PUT", body: JSON.stringify({ is_post_disabled: true }) });
      await rest(`circle_cohorts?number=eq.${c.number}`, { method: "PATCH", body: JSON.stringify({ posting_week: null }) });
      done.push(`closed cohort ${c.number}`);
      continue;
    }

    await circle(`/spaces/${c.circle_space_id}`, { method: "PUT", body: JSON.stringify({ is_post_disabled: false }) });
    if (c.weekly_post_id) {
      await circle(`/posts/${c.weekly_post_id}`, { method: "PUT", body: JSON.stringify({ is_pinned: false }) });
    }
    const postId = await createPost(c.circle_space_id, `Week ${week}: post your 1-minute video`, [
      "Feedback day is here! This space is open for posting for the next 48 hours.",
      "Share your 1-minute impromptu video as a new post in this space, then leave feedback on your cohort-mates' videos.",
    ], true);
    await rest(`circle_cohorts?number=eq.${c.number}`, {
      method: "PATCH",
      body: JSON.stringify({ posting_week: week, weekly_post_id: postId }),
    });
    done.push(`opened week ${week} for cohort ${c.number}`);
  }
  return done;
}
