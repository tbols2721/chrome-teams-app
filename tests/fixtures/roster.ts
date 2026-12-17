// Synthetic People panel and attendance report. The structure follows what
// Teams must expose for screen readers (a labelled tree with sections, a grid
// with column headers); the names, addresses, and class names are invented.

export const ROSTER_HTML = `
<div role="complementary" aria-label="Participants">
  <h2>Participants</h2>
  <div role="tree" aria-label="Participants list">
    <div role="treeitem" aria-expanded="true" aria-label="In this meeting (3)">
      <span>In this meeting (3)</span>
      <div role="group">
        <div role="treeitem" aria-label="Ana Ruiz, Organizer, Unmuted">
          <img alt="Ana Ruiz" src="data:,">
          <div><span>Ana Ruiz</span><span>Organizer</span></div>
          <button aria-label="More options">...</button>
        </div>
        <div role="treeitem" aria-label="Sam Lee, Muted">
          <div><span title="sam.lee@example.com">Sam Lee</span><span>Project manager</span></div>
          <span aria-label="Muted"></span>
        </div>
        <div role="treeitem" aria-label="Dana Park (Guest), Muted, Hand raised">
          <div><span>Dana Park (Guest)</span></div>
          <button>Mute</button>
        </div>
      </div>
    </div>
    <div role="treeitem" aria-expanded="true" aria-label="Others invited (1)">
      <span>Others invited (1)</span>
      <div role="group">
        <div role="treeitem" aria-label="Lee Chen"><div><span>Lee Chen</span></div></div>
      </div>
    </div>
  </div>
</div>`;

export const ATTENDANCE_HTML = `
<div role="grid" aria-label="Attendance">
  <div role="row">
    <div role="columnheader">Name</div><div role="columnheader">First join</div><div role="columnheader">Last leave</div>
    <div role="columnheader">In-meeting duration</div><div role="columnheader">Email</div><div role="columnheader">Role</div>
  </div>
  <div role="row">
    <div role="gridcell">Ana Ruiz</div><div role="gridcell">12/16/26, 3:00:05 PM</div><div role="gridcell">12/16/26, 3:58:40 PM</div>
    <div role="gridcell">58m 35s</div><div role="gridcell">ana.ruiz@example.com</div><div role="gridcell">Organizer</div>
  </div>
  <div role="row">
    <div role="gridcell">Dana Park (Guest)</div><div role="gridcell">12/16/26, 3:10:00 PM</div><div role="gridcell">12/16/26, 3:30:00 PM</div>
    <div role="gridcell">20m</div><div role="gridcell"></div><div role="gridcell">Attendee</div>
  </div>
</div>`;
