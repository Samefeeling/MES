/** The app's one background beat: the PMD_LiveStatus mirror push, the Live
 *  Status view's re-read and the SOC page's check for new data all run on
 *  it (plus once when the iPad wakes). 5 minutes keeps SharePoint load low;
 *  a live value can be up to one beat old on another device. */
export const LIVE_TICK_MS = 5 * 60_000;
