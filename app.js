(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const COMPACT_BREAKPOINT = 1180;
  const TABLET_MAX = 1366;
  let currentUser = null;
  let domainConfig = {};

  function authHeaders() {
    const token = localStorage.getItem("fwo-token");
    return {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    };
  }

  async function checkAuth() {
    const token = localStorage.getItem("fwo-token");
    if (!token) {
      showLoginView();
      return false;
    }
    try {
      const res = await fetch(API.me, { headers: authHeaders() });
      if (!res.ok) {
        showLoginView();
        return false;
      }
      const data = await res.json();
      currentUser = data.user;
      renderAdminPanel();
      domainConfig = data.domain_config?.prompt_config || {};
      return true;
    } catch {
      showLoginView();
      return false;
    }
  }

  async function doLogin(username, password) {
    const res = await fetch(API.login, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    if (!res.ok) {
      const data = await res.json();
      throw new Error(data.error || "Login failed");
    }
    const { token } = await res.json();
    localStorage.setItem("fwo-token", token);
    const meRes = await fetch(API.me, {
      headers: { Authorization: "Bearer " + token },
    });
    const data = await meRes.json();
    currentUser = data.user;
    domainConfig = data.domain_config?.prompt_config || {};
  }

  function doLogout() {
    localStorage.removeItem("fwo-token");
    currentUser = null;
    domainConfig = {};
    showLoginView();
  }

  function showLoginView() {
    $("loginView").style.display = "flex";
    $("homeView").style.display = "none";
    $("jobsView").style.display = "none";
  }

  function showMainView() {
    $("loginView").style.display = "none";
    $("homeView").style.display = "flex";
  }

  function bindLoginForm() {
    $("loginForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errorEl = $("loginError");
      errorEl.style.display = "none";
      try {
        await doLogin(
          $("loginUsername").value.trim(),
          $("loginPassword").value,
        );
        showMainView();
        await initApp();
      } catch (err) {
        errorEl.textContent = err.message;
        errorEl.style.display = "block";
      }
    });
  }

  let rdSelectedDate =
    null; /* home date picker selected date — must be declared before getTodaysTasks */
  /* Cache the MediaQueryList object once — avoids creating a new object on every call */
  const _mqTouch = window.matchMedia("(hover: none) and (pointer: coarse)");
  const isCompactLayout = () =>
    window.innerWidth <= COMPACT_BREAKPOINT ||
    (window.innerWidth <= TABLET_MAX && _mqTouch.matches);

  /* Module-level render version counters (replaces function-expando properties) */
  let _mobileRoadVer = 0;
  let _desktopRoadVer = 0;

  /* ─── Theme ─── */
  function getStoredTheme() {
    try {
      return localStorage.getItem("fwo-theme");
    } catch (e) {
      return null;
    }
  }
  function setStoredTheme(v) {
    try {
      localStorage.setItem("fwo-theme", v);
    } catch (e) {}
  }

  function updateThemeUI(isDark) {
    document.querySelectorAll(".theme-toggle-pill").forEach((el) => {
      el.classList.toggle("is-dark", isDark);
      el.classList.toggle("is-light", !isDark);
    });
    if (isDark) document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");
    const filterDate = document.getElementById("filterDate");
    if (filterDate) filterDate.style.colorScheme = isDark ? "dark" : "light";
  }

  const initialDark =
    getStoredTheme() === "dark" ||
    (!getStoredTheme() && matchMedia("(prefers-color-scheme:dark)").matches);
  updateThemeUI(initialDark);

  document.addEventListener("click", (e) => {
    const toggle = e.target.closest(".theme-toggle-pill");
    if (toggle) {
      const isDark =
        document.documentElement.getAttribute("data-theme") === "dark";
      const nextDark = !isDark;
      updateThemeUI(nextDark);
      setStoredTheme(nextDark ? "dark" : "light");
      applyColor(getStoredColor() || "#a80e4c");
      // Re-render both roads after theme change so SVG colors (read via
      // getPropertyValue) pick up the new CSS variable values.
      // One rAF ensures data-theme attribute is fully applied before sampling.
      requestAnimationFrame(() => {
        try {
          enforceHomeLayout();
        } catch (e) {}
      });
    }
  });

  function renderAdminPanel() {
    const adminPanel = document.getElementById("adminPanel");
    if (currentUser?.is_admin) {
      adminPanel.style.display = "block";
      fetch(BACKEND_URL + "/admin/users", { headers: authHeaders() })
        .then((res) => res.json())
        .then((users) => {
          const sel = document.getElementById("csvTargetUser");
          if (sel) {
            sel.innerHTML = users
              .map((u) => `<option value="${u.id}">${u.username}</option>`)
              .join("");
          }
        });
    } else {
      if (adminPanel) adminPanel.style.display = "none";
    }
  }

  document
    .getElementById("csvUploadBtn")
    ?.addEventListener("click", async () => {
      const fd = new FormData();
      fd.append("file", document.getElementById("csvFile").files[0]);
      fd.append(
        "target_user_id",
        document.getElementById("csvTargetUser").value,
      );
      const res = await fetch(BACKEND_URL + "/api/workorders/upload", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + localStorage.getItem("fwo-token"),
        },
        body: fd,
      });
      const result = await res.json();
      document.getElementById("csvResult").textContent = result.error
        ? result.error
        : `Imported: ${result.imported}, Skipped: ${result.skipped}`;
    });

  /* ─── Global Color Settings ─── */
  function getStoredColor() {
    try {
      return localStorage.getItem("fwo-color");
    } catch (e) {
      return null;
    }
  }
  function setStoredColor(v) {
    try {
      localStorage.setItem("fwo-color", v);
    } catch (e) {}
  }

  /* Shared hex parser — avoids duplicating slice/parseInt in hexToRgba and darkenHex */
  function hexToRgb(hex) {
    return {
      r: parseInt(hex.slice(1, 3), 16),
      g: parseInt(hex.slice(3, 5), 16),
      b: parseInt(hex.slice(5, 7), 16),
    };
  }
  function hexToRgba(hex, alpha) {
    const { r, g, b } = hexToRgb(hex);
    return `rgba(${r},${g},${b},${alpha})`;
  }
  function darkenHex(hex, factor) {
    const { r, g, b } = hexToRgb(hex);
    const dr = Math.max(0, Math.round(r * (1 - factor)));
    const dg = Math.max(0, Math.round(g * (1 - factor)));
    const db = Math.max(0, Math.round(b * (1 - factor)));
    const toHex = (n) => n.toString(16).padStart(2, "0");
    return `#${toHex(dr)}${toHex(dg)}${toHex(db)}`;
  }
  let _lastAppliedColorKey = null;
  function applyColor(val) {
    if (!val) return;
    /* Skip re-applying the same color in the same theme — prevents redundant CSS variable writes */
    const isDark =
      document.documentElement.getAttribute("data-theme") === "dark";
    const cacheKey = val + (isDark ? ":dark" : ":light");
    if (cacheKey === _lastAppliedColorKey) return;
    _lastAppliedColorKey = cacheKey;
    document.documentElement.style.setProperty("--brand-maroon", val);
    document.documentElement.style.setProperty(
      "--brand-maroon-hover",
      darkenHex(val, isDark ? 0.08 : 0.16),
    );
    document.documentElement.style.setProperty(
      "--brand-maroon-light",
      hexToRgba(val, isDark ? 0.15 : 0.1),
    );
    setStoredColor(val);

    document
      .querySelectorAll(".theme-picker-btn")
      .forEach((btn) => (btn.style.backgroundColor = val));
    document.querySelectorAll(".theme-swatch").forEach((sw) => {
      sw.classList.toggle(
        "active",
        sw.dataset.color.toLowerCase() === val.toLowerCase(),
      );
    });
  }

  function mountSharedThemePicker() {
    const picker = $("sharedThemePicker");
    if (!picker) return;
    const isMobile = isCompactLayout();
    const homeVisible =
      $("homeView") && !$("homeView").classList.contains("hidden");
    let host;
    if (isMobile) {
      host = homeVisible ? $("themeHostMobile") : $("themeHostWorklist");
    } else {
      host = homeVisible ? $("themeHostHome") : $("themeHostMain");
    }
    if (host && picker.parentElement !== host) host.appendChild(picker);
  }

  applyColor(getStoredColor() || "#a80e4c");

  function positionThemePopup(popup) {
    if (!popup) return;
    popup.style.left = "";
    popup.style.right = "0";
    popup.style.transform = "";
    const rect = popup.getBoundingClientRect();
    let shift = 0;
    if (rect.right > window.innerWidth - 8)
      shift -= rect.right - (window.innerWidth - 8);
    if (rect.left < 8) shift += 8 - rect.left;
    if (shift !== 0) popup.style.transform = `translateX(${shift}px)`;
  }

  document.addEventListener("click", (e) => {
    const pickerBtn = e.target.closest(".theme-picker-btn");
    if (pickerBtn) {
      e.stopPropagation();
      const popup = pickerBtn.nextElementSibling;
      const isOpen = popup.classList.contains("open");
      document
        .querySelectorAll(".theme-picker-popup")
        .forEach((p) => p.classList.remove("open"));
      if (!isOpen) {
        popup.classList.add("open");
        positionThemePopup(popup);
      }
      return;
    }

    const swatch = e.target.closest(".theme-swatch");
    if (swatch) {
      e.stopPropagation();
      applyColor(swatch.dataset.color);
      document
        .querySelectorAll(".theme-picker-popup")
        .forEach((p) => p.classList.remove("open"));
      return;
    }

    if (!e.target.closest(".theme-picker-popup")) {
      document
        .querySelectorAll(".theme-picker-popup")
        .forEach((p) => p.classList.remove("open"));
    }
    // Dismiss road dashboard callouts on outside click
    if (!e.target.closest(".rd-wo-card") && !e.target.closest(".rd-callout")) {
      document
        .querySelectorAll(".rd-callout.visible")
        .forEach((c) => c.classList.remove("visible"));
    }
  });

  /* ─── Grid & Layout Helpers ─── */
  function updateGridLayout() {
    if (isCompactLayout()) {
      // Mobile - reset inline styles to rely on CSS
      document.querySelector(".app-shell").style.gridTemplateColumns = "";
      return;
    }

    const isCollapsed = document
      .querySelector(".app-shell")
      .classList.contains("sidebar-collapsed");
    const isHome = !$("homeView").classList.contains("hidden");

    document.querySelector(".app-shell").style.gridTemplateColumns = isCollapsed
      ? "0px 1fr"
      : "var(--sidebar-width) 1fr";

    if (isHome) {
      const homeExpandBtn = document.getElementById("homeSidebarExpand");
      if (homeExpandBtn)
        homeExpandBtn.style.display = isCollapsed ? "flex" : "none";
    } else {
      const jobsExpandBtn = document.getElementById("sidebarExpand");
      if (jobsExpandBtn)
        jobsExpandBtn.style.display = isCollapsed ? "flex" : "none";
    }
  }

  /* ─── Navigation (Home vs Jobs) ─── */
  function switchView(view) {
    const homeView = $("homeView"),
      jobsView = $("jobsView");
    const navItems = document.querySelectorAll(
      ".sidebar-nav-item, .nav-item, .bn-item",
    );

    navItems.forEach((n) => {
      n.classList.toggle("active", n.dataset.nav === view);
    });

    /* Use only classList.hidden — CSS has `.hidden { display:none !important }`.
       Dropping the redundant style.display assignments keeps one visibility mechanism. */
    if (view === "home") {
      homeView.classList.remove("hidden");
      jobsView.classList.add("hidden");
      if (document.querySelector(".app-shell"))
        document
          .querySelector(".app-shell")
          .classList.remove("mobile-detail-open");
    } else {
      homeView.classList.add("hidden");
      jobsView.classList.remove("hidden");
    }

    updateGridLayout();
    mountSharedThemePicker();
    const homeScroll = homeView.querySelector(".home-container");
    if (homeScroll) homeScroll.scrollTop = 0;
    else homeView.scrollTo(0, 0);
    // Also reset mobile road scroll
    const mrScroll = $("mrScroll");
    if (mrScroll) mrScroll.scrollTop = 0;
    jobsView.scrollTo(0, 0);

    // Container was hidden while on Jobs view, so the SVG would be built with zero width.
    // Re-render after a paint delay once the layout has taken effect.
    if (view === "home") {
      requestAnimationFrame(() => {
        setTimeout(enforceHomeLayout, 120);
      });
    }
  }

  document
    .querySelectorAll(".sidebar-nav-item, .nav-item, .bn-item")
    .forEach((i) => {
      i.addEventListener("click", (e) => {
        if (i.tagName === "A") e.preventDefault();
        switchView(i.dataset.nav);
      });
    });

  // (View All Jobs button removed — road dashboard START button handles navigation)
  /* ═══════════════════════════════════════════════════════
     MOBILE ROAD — PWA home (separate from desktop road)
     Uses same data/sorting helpers, own DOM + SVG logic.
     ═══════════════════════════════════════════════════════ */

  /* ─── Road color helper — reliable theme-aware colors for SVG ───────────────
     getPropertyValue on stylesheet custom properties can return stale/empty
     values during the rAF render loop. We read brand-maroon from the inline
     style (always current) and derive bg/border from a hardcoded theme map. */
  function getRoadColors() {
    const isDark =
      document.documentElement.getAttribute("data-theme") === "dark";
    const maroon =
      document.documentElement.style
        .getPropertyValue("--brand-maroon")
        .trim() || "#A80E4C";
    return {
      surface: isDark ? "#2e323b" : "#E6E6E6", // --border-color
      edge: isDark ? "#111318" : "#F8F8FB", // --bg-page
      dash: maroon,
    };
  }

  function buildRoadPath(pts) {
    if (pts.length < 2) return "";
    let d = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i],
        p1 = pts[i + 1];
      const tension = Math.abs(p1.y - p0.y) * 0.4;
      d += ` C ${p0.x} ${p0.y + tension}, ${p1.x} ${p1.y - tension}, ${p1.x} ${p1.y}`;
    }
    return d;
  }

  async function renderMobileRoad(items) {
    const container = $("mrTasksContainer");
    const countEl = $("mrTaskCount");
    const wordEl = $("mrTaskWord");
    if (!container) return;

    const todayList = getTodaysTasks(items);
    const sorted = todayList
      .slice()
      .sort(
        (a, b) =>
          parseWindowStartMinutes(a.appointmentwindow) -
          parseWindowStartMinutes(b.appointmentwindow),
      );

    if (countEl) countEl.textContent = sorted.length;
    if (wordEl) wordEl.textContent = sorted.length === 1 ? "Task" : "Tasks";

    // Also keep the mr-date up to date
    const mrDateEl = $("mrDate");
    if (mrDateEl && !mrDateEl.textContent) {
      const n = new Date();
      mrDateEl.textContent =
        String(n.getDate()).padStart(2, "0") +
        "." +
        String(n.getMonth() + 1).padStart(2, "0") +
        "." +
        n.getFullYear();
    }

    container.innerHTML = "";

    if (sorted.length === 0) {
      container.innerHTML =
        '<div class="mr-empty"><div class="mr-empty-icon">📋</div><div class="mr-empty-text">No tasks today</div><div class="mr-empty-hint">Select a date from the calendar</div></div>';
      return;
    }

    // ── Same SVG road generator as desktop, tuned for narrow phone width ──
    function generateMobileRoadSVG(containerEl, taskCount) {
      const totalW = containerEl.offsetWidth;
      if (totalW < 10) return null;

      // Calculate actual height from row positions using offsetTop (scroll-immune)
      // getBoundingClientRect is viewport-relative and gives wrong results when scrolled
      const allRows = containerEl.querySelectorAll(
        ".mr-task-row, .mr-distance-row",
      );
      if (!allRows.length) return null;
      const lastRow = allRows[allRows.length - 1];
      const totalH = lastRow.offsetTop + lastRow.offsetHeight + 20; // 20px bottom padding
      if (totalH < 10) return null;

      const _rc = getRoadColors();
      const colorRoadSurface = _rc.surface;
      const colorRoadEdge = _rc.edge;
      const colorCenterDash = _rc.dash;

      const roadWidth = 40;
      const edgeWidth = 3;
      const dashWidth = 1.5;

      const rows = containerEl.querySelectorAll(
        ".mr-task-row, .mr-distance-row",
      );
      const yPositions = [],
        rowTypes = [];
      rows.forEach((row) => {
        // offsetTop is relative to container — scroll-immune unlike getBoundingClientRect
        yPositions.push(row.offsetTop + row.offsetHeight / 2);
        rowTypes.push(row.classList.contains("mr-task-row") ? "task" : "dist");
      });

      const centerX = totalW * 0.25; // road at ~25% from left edge
      const amplitude = Math.min(40, totalW * 0.11); // tighter swing

      const waypoints = [{ x: centerX, y: 0 }];
      yPositions.forEach((y, i) => {
        if (rowTypes[i] === "task") {
          waypoints.push({ x: centerX - amplitude, y });
        } else {
          waypoints.push({ x: centerX + amplitude * 0.5, y });
        }
      });
      waypoints.push({ x: centerX, y: totalH });

      const mainPath = buildRoadPath(waypoints);
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", `0 0 ${totalW} ${totalH}`);
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
      // Set explicit pixel dimensions — container height may be 0 if all children are absolute
      svg.style.cssText = `position:absolute;top:0;left:0;width:${totalW}px;height:${totalH}px;display:block;pointer-events:none;`;

      const edge = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path",
      );
      edge.setAttribute("d", mainPath);
      edge.setAttribute("fill", "none");
      edge.setAttribute("stroke", colorRoadEdge);
      edge.setAttribute("stroke-width", String(roadWidth + edgeWidth * 2));
      edge.setAttribute("stroke-linecap", "round");
      svg.appendChild(edge);

      const surface = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path",
      );
      surface.setAttribute("d", mainPath);
      surface.setAttribute("fill", "none");
      surface.setAttribute("stroke", colorRoadSurface);
      surface.setAttribute("stroke-width", String(roadWidth));
      surface.setAttribute("stroke-linecap", "round");
      svg.appendChild(surface);

      const dash = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path",
      );
      dash.setAttribute("d", mainPath);
      dash.setAttribute("fill", "none");
      dash.setAttribute("stroke", colorCenterDash);
      dash.setAttribute("stroke-width", String(dashWidth));
      dash.setAttribute("stroke-dasharray", "8 6");
      dash.setAttribute("opacity", "0.5");
      svg.appendChild(dash);

      return {
        svg,
        waypoints,
        centerX,
        amplitude,
        rowData: yPositions.map((y, i) => ({
          y,
          type: rowTypes[i],
          x:
            rowTypes[i] === "task"
              ? centerX - amplitude
              : centerX - amplitude * 0.3,
        })),
      };
    }

    // ── Build DOM rows (same pattern as desktop renderRoadDashboard) ──
    const roadWrap = document.createElement("div");
    roadWrap.className = "mr-road-svg-wrap";
    container.appendChild(roadWrap);

    const rdDoneCheckSvg = `<svg viewBox="0 0 12 12" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 6l3 3 5-5"/></svg>`;
    const locPinSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`;

    for (let idx = 0; idx < sorted.length; idx++) {
      const wo = sorted[idx];
      const done = await isWorkOrderDone(wo);
      const timeStr = extractTimeOnly(wo.appointmentwindow);

      const row = document.createElement("div");
      row.className = "mr-task-row";
      row.dataset.woId = wo.workorderid;
      row.innerHTML = `
        <div class="mr-task-center"><div class="mr-step-circle ${done ? "completed" : ""}">${idx + 1}</div></div>
        <div class="mr-col-right">
          <div class="mr-time-slot">${esc(timeStr)}</div>
          <div class="mr-wo-card ${done ? "is-done" : ""}" data-wo-id="${esc(wo.workorderid)}">
            ${done ? `<div class="mr-wo-done-check">${rdDoneCheckSvg}</div>` : ""}
            <div class="mr-wo-id">${esc(wo.workorderid)}</div>
            <div class="mr-wo-title">${esc(wo.jobtype || "Work Order")}</div>
            <div class="mr-wo-loc">${locPinSvg}<span>${esc(wo.location || "—")}</span></div>
          </div>
        </div>`;
      container.appendChild(row);

      // Tap → open work order (same logic as desktop card click)
      row.querySelector(".mr-wo-card").addEventListener("click", () => {
        switchView("worklist");
        selectWO(wo.workorderid);
      });

      // Distance row between stops
      if (idx < sorted.length - 1) {
        const distRow = document.createElement("div");
        distRow.className = "mr-distance-row";
        const km = getDistanceBetween(idx);
        distRow.innerHTML = `<div class="mr-distance">${km}<span class="mr-dist-unit">km</span></div>`;
        container.appendChild(distRow);
      }
    }

    // ── Generate road SVG + position elements after layout ──
    // Use a retry loop instead of a single RAF — scrollHeight is 0 until the browser
    // has fully painted the rows. A single RAF fires too early on re-renders.
    const _ver = ++_mobileRoadVer;

    function attemptMobileRoadSVG(attemptsLeft) {
      if (_ver !== _mobileRoadVer) return; // stale — newer render started
      if (attemptsLeft <= 0) return; // give up after max retries

      const h = container.scrollHeight; // used only as a rough proxy — rows must exist
      const w = container.offsetWidth;
      const rowCheck = container.querySelectorAll(".mr-task-row");

      if (
        w < 10 ||
        !rowCheck.length ||
        rowCheck[0].getBoundingClientRect().height < 1
      ) {
        // Layout not ready yet — retry after a short delay
        requestAnimationFrame(() => attemptMobileRoadSVG(attemptsLeft - 1));
        return;
      }

      const result = generateMobileRoadSVG(container, sorted.length);
      if (!result) {
        requestAnimationFrame(() => attemptMobileRoadSVG(attemptsLeft - 1));
        return;
      }

      // Clear any previously inserted SVG before adding new one
      const existing = roadWrap.querySelector("svg");
      if (existing) existing.remove();

      // Set container to explicit pixel height — flex containers collapse to 0
      // when all children are position:absolute. This gives the SVG a real space.
      const svgH = parseInt(result.svg.style.height);
      container.style.minHeight = svgH + "px";
      roadWrap.style.width = w + "px";
      roadWrap.style.height = svgH + "px";
      roadWrap.appendChild(result.svg);

      // Pixel-position each row element onto the road centre
      const CIRCLE_R = 16; // half of 32px circle
      const containerW = w;
      // Card column starts at ~42% from left — well clear of road — fills to 8px from right edge
      const CARD_COL_LEFT = Math.round(containerW * 0.4);
      const CARD_COL_WIDTH = containerW - CARD_COL_LEFT - 22;

      const rows = container.querySelectorAll(".mr-task-row, .mr-distance-row");
      rows.forEach((row, i) => {
        if (i >= result.rowData.length) return;
        const rd = result.rowData[i];
        if (rd.type === "task") {
          const roadCX = result.centerX - result.amplitude;
          // step circle — centred on road
          const ctr = row.querySelector(".mr-task-center");
          if (ctr) ctr.style.left = roadCX + "px";
          // card column — fixed left anchor, fills rightward
          const colR = row.querySelector(".mr-col-right");
          if (colR) {
            colR.style.left = CARD_COL_LEFT + "px";
            colR.style.width = CARD_COL_WIDTH + "px";
          }
          const card = row.querySelector(".mr-wo-card");
          if (card) card.style.width = "100%";
        } else {
          const dist = row.querySelector(".mr-distance");
          if (dist) dist.style.left = result.centerX - result.amplitude + "px";
        }
      });

      // ── Mobile agent — same walk/idle logic as desktop ──
      const agentEl = $("mrAgent");
      const scrollEl = $("mrScroll");
      if (agentEl && scrollEl) {
        // Agent PNG is now embedded directly in #mrAgent HTML — no copy needed

        const taskPoints = result.rowData.filter((r) => r.type === "task");
        if (taskPoints.length > 0) {
          const timeline = $("mrTimeline");
          const tRect = timeline
            ? timeline.getBoundingClientRect()
            : { top: 0, left: 0 };
          const cRect = container.getBoundingClientRect();
          const offX = cRect.left - tRect.left;
          const offY = cRect.top - tRect.top;
          const sRect0 = scrollEl.getBoundingClientRect();
          const cScrollOff = cRect.top - sRect0.top + scrollEl.scrollTop;

          function placeMrAgent(pt) {
            agentEl.style.left =
              result.centerX - result.amplitude + offX + "px";
            agentEl.style.top = pt.y + offY + "px";
          }
          function nearestMrIdx() {
            // Adaptive focal point so first and last tasks are reachable.
            // Near the top of the scroll use a higher focal point; near the
            // bottom use a lower one. Linear interpolation between them.
            const maxScroll = scrollEl.scrollHeight - scrollEl.clientHeight;
            const scrollRatio =
              maxScroll > 0 ? scrollEl.scrollTop / maxScroll : 0;
            // focal point: 25% from top when scrolled to top → 75% when at bottom
            const focal = scrollEl.clientHeight * (0.25 + scrollRatio * 0.5);
            const mid = scrollEl.scrollTop + focal;
            let best = 0,
              minD = Infinity;
            taskPoints.forEach((pt, i) => {
              const d = Math.abs(cScrollOff + pt.y - mid);
              if (d < minD) {
                minD = d;
                best = i;
              }
            });
            // Snap to first task when very close to top, last task when at bottom
            if (scrollEl.scrollTop <= 4) return 0;
            if (maxScroll > 0 && scrollEl.scrollTop >= maxScroll - 4)
              return taskPoints.length - 1;
            return best;
          }

          placeMrAgent(taskPoints[0]);
          agentEl.style.display = "block";

          if (scrollEl._mrAgentHandler)
            scrollEl.removeEventListener("scroll", scrollEl._mrAgentHandler);
          if (scrollEl._mrIdleTimer) clearTimeout(scrollEl._mrIdleTimer);

          scrollEl._mrAgentHandler = () => {
            agentEl.classList.add("is-walking");
            placeMrAgent(taskPoints[nearestMrIdx()]);
            clearTimeout(scrollEl._mrIdleTimer);
            scrollEl._mrIdleTimer = setTimeout(() => {
              agentEl.classList.remove("is-walking");
              placeMrAgent(taskPoints[nearestMrIdx()]);
            }, 250);
          };
          scrollEl.addEventListener("scroll", scrollEl._mrAgentHandler, {
            passive: true,
          });
        }
      }
    }

    // Start the retry loop — allow up to 15 attempts (~15 RAF frames ≈ 250ms)
    requestAnimationFrame(() => attemptMobileRoadSVG(15));
  }

  async function updateHomeDate() {
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, "0");
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dateStr = `${dd}.${mm}.${now.getFullYear()}`;
    // Mobile road date
    const mrDate = $("mrDate");
    if (mrDate) mrDate.textContent = dateStr;
    // Desktop road date
    const rdDate = $("rdDate");
    if (rdDate) rdDate.textContent = dateStr;
  }

  function getPriorityWeight(value) {
    const p = String(value || "").toLowerCase();
    if (p.includes("p1") || p.includes("urgent") || p.includes("critical"))
      return 1;
    if (p.includes("p2")) return 2;
    if (p.includes("p3")) return 3;
    return 4;
  }
  /* CSS class variant — used in renderStartPack and renderEndPack (was duplicated in both) */
  function getPriClass(val) {
    const k = (val || "").toLowerCase();
    if (k.includes("p1") || k.includes("urgent")) return "p1";
    if (k.includes("p2")) return "p2";
    if (k.includes("p3")) return "p3";
    return "p4";
  }
  function parseWindowStartMinutes(windowText) {
    const m = String(windowText || "").match(/(\d{1,2}):(\d{2})/);
    if (!m) return Number.MAX_SAFE_INTEGER;
    return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  }
  function isResolvedStatus(status) {
    const s = String(status || "").toLowerCase();
    return (
      s.includes("done") ||
      s.includes("complete") ||
      s.includes("resolved") ||
      s.includes("closed")
    );
  }
  async function hasEndPackForWorkOrder(woId) {
    if (!woId) return false;
    const cached = await loadPack(woId, "end");
    return !!(cached && typeof cached === "object");
  }
  async function isWorkOrderDone(item) {
    if (!item) return false;
    return (
      isResolvedStatus(item.status) ||
      (await hasEndPackForWorkOrder(item.workorderid))
    );
  }

  /* ─── Road Dashboard Read-Status helpers ─── */
  function getReadStatus(woId) {
    return (
      getCacheItem("read-" + woId) || { brief: false, nba: false, carry: false }
    );
  }
  function setReadStatus(woId, key, val) {
    const st = getReadStatus(woId);
    st[key] = val;
    setCacheItem("read-" + woId, st);
    saveState(woId, {
      read_brief: st.brief ? 1 : 0,
      read_nba: st.nba ? 1 : 0,
      read_carry: st.carry ? 1 : 0,
    });
  }

  /* ─── Simulated distances between stops ─── */
  function getDistanceBetween(idx) {
    return [15, 12, 22, 18, 8, 14, 10][idx % 7];
  }

  /* ─── Extract time portion from appointmentwindow ─── */
  function extractTimeOnly(windowStr) {
    const s = String(windowStr || "");
    // Match patterns like "09:00 - 11:00" or "2026-02-25 09:00 - 11:00"
    const m = s.match(/(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/);
    if (m) return m[1] + " - " + m[2];
    const t = s.match(/(\d{1,2}:\d{2})/);
    if (t) return t[1];
    return s;
  }

  /* ─── Filter tasks by selected date (home date picker or today) ─── */
  function getTodaysTasks(items) {
    // When no date is explicitly selected, show ALL tasks
    if (!rdSelectedDate) return items;
    // When a specific date IS selected from calendar, filter to that date
    const targetStr = rdSelectedDate;
    const filtered = items.filter((i) => {
      const dateKeys = extractDateKeysFromText(i.appointmentwindow || "");
      return dateKeys.has(targetStr);
    });
    return filtered;
  }

  /* ─── SVG icon helpers ─── */
  const rdIconBrief = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="14 2 14 8 20 8"></polyline><path d="M16 22H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8l6 6v12a2 2 0 0 1-2 2z"></path></svg>`;
  const rdIconNba = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"></path><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>`;
  const rdIconCarry = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="14" rx="2" ry="2"></rect><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"></path></svg>`;
  const rdCheckSvg = `<svg viewBox="0 0 12 12"><path d="M2 6l3 3 5-5" /></svg>`;
  const rdLocPin = `<svg class="rd-wo-loc-icon" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`;
  const rdDoneCheck = `<svg viewBox="0 0 12 12" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 6l3 3 5-5"/></svg>`;

  /* ─── Active callout tracking ─── */
  let activeCalloutWoId = null;
  let calloutHideTimer = null;

  function showCallout(woId, cardEl) {
    hideAllCallouts();
    clearTimeout(calloutHideTimer);
    const callout = cardEl.querySelector(".rd-callout");
    if (!callout) return;
    activeCalloutWoId = woId;
    // Refresh read states
    const st = getReadStatus(woId);
    callout.querySelectorAll(".rd-callout-check").forEach((btn) => {
      const key = btn.dataset.key;
      btn.classList.toggle("is-read", !!st[key]);
    });
    callout.classList.add("visible");
  }

  function hideAllCallouts() {
    activeCalloutWoId = null;
    document
      .querySelectorAll(".rd-callout.visible")
      .forEach((c) => c.classList.remove("visible"));
  }

  /* ─── Render Road Dashboard ─── */
  async function renderRoadDashboard(items) {
    const container = $("rdTasksContainer");
    const countEl = $("rdTaskCount");
    if (!container) return;

    const todayList = getTodaysTasks(items);
    // Sort by appointment time
    const sorted = todayList.slice().sort((a, b) => {
      const ta = parseWindowStartMinutes(a.appointmentwindow);
      const tb = parseWindowStartMinutes(b.appointmentwindow);
      return ta - tb;
    });

    if (countEl) {
      countEl.textContent = sorted.length;
      // Pluralize: update the trailing text node after the <span>
      const headline = countEl.parentElement;
      if (headline) {
        const lastNode = headline.lastChild;
        if (lastNode && lastNode.nodeType === Node.TEXT_NODE) {
          lastNode.textContent = sorted.length === 1 ? " Task" : " Tasks";
        }
      }
    }
    container.innerHTML = "";

    if (sorted.length === 0) {
      container.innerHTML =
        '<div class="rd-empty-state"><div class="rd-empty-icon">📋</div><div class="rd-empty-text">No tasks scheduled for this date</div><div class="rd-empty-hint">Select a different date from the calendar</div></div>';
      return;
    }

    // Generate dynamic winding road SVG based on task count
    function generateRoadSVG(containerEl, taskCount) {
      const totalH = containerEl.scrollHeight;
      const totalW = containerEl.offsetWidth;
      if (totalH < 10 || totalW < 10) return null;

      // Use getRoadColors() — direct theme-aware values, bypass getPropertyValue timing issues
      const _rc = getRoadColors();
      const colorRoadSurface = _rc.surface;
      const colorRoadEdge = _rc.edge;
      const colorCenterDash = _rc.dash;

      // Road properties
      const roadWidth = 52; // width of the gray road surface
      const edgeWidth = 3; // white edge line thickness
      const dashWidth = 2; // center dashed line thickness

      // Measure actual row positions to place curves accurately
      const rows = containerEl.querySelectorAll(
        ".rd-task-row, .rd-distance-row",
      );
      const yPositions = []; // center Y of each row
      const rowTypes = []; // 'task' or 'dist'
      rows.forEach((row) => {
        const rect = row.getBoundingClientRect();
        const containerRect = containerEl.getBoundingClientRect();
        const cy = rect.top - containerRect.top + rect.height / 2;
        yPositions.push(cy);
        rowTypes.push(row.classList.contains("rd-task-row") ? "task" : "dist");
      });

      // Road sits at true horizontal center of the container
      const centerX = totalW * 0.5;
      // Amplitude of the S-curve swing
      const amplitude = 55;

      // Build waypoints: at task rows, road center is LEFT of center column
      // at distance rows, road center is RIGHT of center column
      const waypoints = []; // {x, y}

      // Start point — above first row, at center
      waypoints.push({ x: centerX, y: 0 });

      yPositions.forEach((y, i) => {
        if (rowTypes[i] === "task") {
          // Road curves LEFT at task rows (step circle + card live here)
          waypoints.push({ x: centerX - amplitude, y: y });
        } else {
          // Road curves RIGHT at distance rows (km badge sits LEFT, near the previous task)
          waypoints.push({ x: centerX + amplitude * 0.5, y: y });
        }
      });

      // End point — below last row, at center
      waypoints.push({ x: centerX, y: totalH });

      const mainPath = buildRoadPath(waypoints);

      // Create the SVG
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", `0 0 ${totalW} ${totalH}`);
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
      svg.style.width = "100%";
      svg.style.height = "100%";

      // 1. Road surface — wide gray stroke
      const roadSurface = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path",
      );
      roadSurface.setAttribute("d", mainPath);
      roadSurface.setAttribute("fill", "none");
      roadSurface.setAttribute("stroke", colorRoadSurface);
      roadSurface.setAttribute("stroke-width", String(roadWidth));
      roadSurface.setAttribute("stroke-linecap", "round");
      roadSurface.setAttribute("stroke-linejoin", "round");
      svg.appendChild(roadSurface);

      // 2. White outer edge (slightly wider than road to create border effect)
      const outerEdge = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path",
      );
      outerEdge.setAttribute("d", mainPath);
      outerEdge.setAttribute("fill", "none");
      outerEdge.setAttribute("stroke", colorRoadEdge);
      outerEdge.setAttribute("stroke-width", String(roadWidth + edgeWidth * 2));
      outerEdge.setAttribute("stroke-linecap", "round");
      outerEdge.setAttribute("stroke-linejoin", "round");
      svg.insertBefore(outerEdge, roadSurface); // behind the road

      // 3. Center dashed line (maroon)
      const centerDash = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path",
      );
      centerDash.setAttribute("d", mainPath);
      centerDash.setAttribute("fill", "none");
      centerDash.setAttribute("stroke", colorCenterDash);
      centerDash.setAttribute("stroke-width", String(dashWidth));
      centerDash.setAttribute("stroke-dasharray", "10 8");
      centerDash.setAttribute("opacity", "0.5");
      svg.appendChild(centerDash);

      return {
        svg,
        waypoints: waypoints,
        centerX,
        amplitude,
        rowData: yPositions.map((y, i) => ({
          y,
          type: rowTypes[i],
          x:
            rowTypes[i] === "task"
              ? centerX - amplitude
              : centerX - amplitude * 0.3,
        })),
      };
    }

    // Create road wrapper
    const roadWrap = document.createElement("div");
    roadWrap.className = "rd-road-svg-wrap";
    container.appendChild(roadWrap);

    // Road SVG is generated after all rows are added (needs container height)

    for (let idx = 0; idx < sorted.length; idx++) {
      const wo = sorted[idx];
      const done = await isWorkOrderDone(wo);
      const readSt = getReadStatus(wo.workorderid);
      const timeStr = extractTimeOnly(wo.appointmentwindow);

      // Build the task row - always: time left, circle center, card right
      const row = document.createElement("div");
      row.className = "rd-task-row";
      row.dataset.woId = wo.workorderid;

      // Card HTML with callout inside
      const cardHtml = `
        <div class="rd-wo-card ${done ? "is-done" : ""}" data-wo-id="${esc(wo.workorderid)}">
          ${done ? `<div class="rd-wo-done-check">${rdDoneCheck}</div>` : ""}
          <div class="rd-wo-id">${esc(wo.workorderid)}</div>
          <div class="rd-wo-title">${esc(wo.jobtype || "Work Order")}</div>
          <div class="rd-wo-loc">${rdLocPin}<span>${esc(wo.location || "—")}</span></div>
          <div class="rd-callout" data-wo-id="${esc(wo.workorderid)}">
            <div class="rd-callout-item">
              <span class="rd-callout-icon">${rdIconBrief}</span>
              <span class="rd-callout-label">Job Brief</span>
              <span class="rd-callout-status ${readSt.brief ? "is-read" : ""}">${rdCheckSvg}</span>
            </div>
            <div class="rd-callout-item">
              <span class="rd-callout-icon">${rdIconNba}</span>
              <span class="rd-callout-label">Next Best Action</span>
              <span class="rd-callout-status ${readSt.nba ? "is-read" : ""}">${rdCheckSvg}</span>
            </div>
            <div class="rd-callout-item">
              <span class="rd-callout-icon">${rdIconCarry}</span>
              <span class="rd-callout-label">Carry List</span>
              <span class="rd-callout-status ${readSt.carry ? "is-read" : ""}">${rdCheckSvg}</span>
            </div>
          </div>
        </div>`;

      row.innerHTML = `
        <div class="rd-col-left"><div class="rd-time-slot">${esc(timeStr)}</div></div>
        <div class="rd-task-center"><div class="rd-step-circle ${done ? "completed" : ""}">${idx + 1}</div></div>
        <div class="rd-col-right">${cardHtml}</div>`;

      container.appendChild(row);

      // Distance row between tasks (not after last)
      if (idx < sorted.length - 1) {
        const distRow = document.createElement("div");
        distRow.className = "rd-distance-row";
        const km = getDistanceBetween(idx);
        distRow.innerHTML = `<div class="rd-distance">${km}<span class="rd-dist-unit">km</span></div>`;
        container.appendChild(distRow);
      }
    }

    // Wire up callout hover and click events
    container.querySelectorAll(".rd-wo-card").forEach((card) => {
      const woId = card.dataset.woId;

      card.addEventListener("mouseenter", () => showCallout(woId, card));
      card.addEventListener("mouseleave", (e) => {
        const callout = card.querySelector(".rd-callout");
        if (callout && callout.contains(e.relatedTarget)) return;
        calloutHideTimer = setTimeout(() => {
          if (activeCalloutWoId === woId) hideAllCallouts();
        }, 200);
      });

      const callout = card.querySelector(".rd-callout");
      if (callout) {
        callout.addEventListener("mouseenter", () =>
          clearTimeout(calloutHideTimer),
        );
        callout.addEventListener("mouseleave", (e) => {
          if (!card.contains(e.relatedTarget)) {
            calloutHideTimer = setTimeout(hideAllCallouts, 200);
          }
        });
      }

      card.addEventListener("click", (e) => {
        if (
          e.target.closest(".rd-callout-check") ||
          e.target.closest(".rd-callout")
        )
          return;
        switchView("worklist");
        selectWO(woId);
      });
    });

    // Generate and insert the road SVG now that all rows are rendered.
    // Retry loop: scrollHeight is 0 until browser paints — single RAF fires too early on re-renders.
    const _rafVersion = ++_desktopRoadVer;

    function attemptDesktopRoadSVG(attemptsLeft) {
      if (_rafVersion !== _desktopRoadVer) return; // stale
      if (attemptsLeft <= 0) return;

      if (!roadWrap || sorted.length <= 0) return;

      const result = generateRoadSVG(container, sorted.length);
      if (!result) {
        requestAnimationFrame(() => attemptDesktopRoadSVG(attemptsLeft - 1));
        return;
      }

      // Clear any previous SVG before inserting new one
      const existingSvg = roadWrap.querySelector("svg");
      if (existingSvg) existingSvg.remove();
      roadWrap.appendChild(result.svg);

      // Position step circles, km badges, and time pills on the road center
      const rows = container.querySelectorAll(".rd-task-row, .rd-distance-row");
      rows.forEach((row, i) => {
        if (i >= result.rowData.length) return;
        const rd = result.rowData[i];
        const roadCenterX = rd.x; // px from left edge of container

        if (rd.type === "task") {
          // Time pill — right edge sits this many px left of step circle center
          const TIME_PILL_OFFSET_PX = 60;
          // Card — left edge sits this many px right of step circle center
          const CARD_OFFSET_PX = 105;

          // Position the step circle on the road center
          const stepCenter = row.querySelector(".rd-task-center");
          if (stepCenter) {
            stepCenter.style.left = roadCenterX + "px";
          }
          // Time pill — right edge sits 60px left of step circle center
          const colLeft = row.querySelector(".rd-col-left");
          if (colLeft) {
            colLeft.style.left = roadCenterX - TIME_PILL_OFFSET_PX + "px";
            colLeft.style.transform = "translate(-100%, -50%)";
          }
          // Card — pushed further right into the open space
          const colRight = row.querySelector(".rd-col-right");
          if (colRight) {
            colRight.style.left = roadCenterX + CARD_OFFSET_PX + "px";
          }
        } else {
          // km badge — aligned with step circles (left swing X)
          const distBadge = row.querySelector(".rd-distance");
          if (distBadge) {
            distBadge.style.left = result.centerX - result.amplitude + "px";
          }
        }
      });

      // ── Agent: tracks scroll, walks while moving, idles when stopped ──
      const agentEl = document.getElementById("rdAgent");
      const scrollEl =
        document.querySelector("#homeView .home-container") ||
        document.getElementById("homeView");
      if (agentEl && scrollEl) {
        const taskPoints = result.rowData.filter((r) => r.type === "task");
        if (taskPoints.length > 0) {
          const timeline = document.getElementById("rdTimeline");
          const timelineRect = timeline
            ? timeline.getBoundingClientRect()
            : { top: 0, left: 0 };
          const containerRect2 = container.getBoundingClientRect();
          const offsetX = containerRect2.left - timelineRect.left;
          const offsetY = containerRect2.top - timelineRect.top;

          const scrollRect0 = scrollEl.getBoundingClientRect();
          const containerScrollOffset =
            containerRect2.top - scrollRect0.top + scrollEl.scrollTop;

          function placeAgent(pt) {
            agentEl.style.left = pt.x + offsetX + "px";
            agentEl.style.top = pt.y + offsetY + "px";
          }

          function nearestNodeIdx() {
            // Adaptive focal point so first and last tasks are reachable
            // (mirrors the mobile road implementation).
            const maxScroll = scrollEl.scrollHeight - scrollEl.clientHeight;
            const scrollRatio =
              maxScroll > 0 ? scrollEl.scrollTop / maxScroll : 0;
            const focal = scrollEl.clientHeight * (0.25 + scrollRatio * 0.5);
            const viewMid = scrollEl.scrollTop + focal;
            let best = 0,
              minDist = Infinity;
            for (let i = 0; i < taskPoints.length; i++) {
              const nodeScrollY = containerScrollOffset + taskPoints[i].y;
              const d = Math.abs(nodeScrollY - viewMid);
              if (d < minDist) {
                minDist = d;
                best = i;
              }
            }
            // Hard-snap to first/last when at scroll extremes
            if (scrollEl.scrollTop <= 4) return 0;
            if (maxScroll > 0 && scrollEl.scrollTop >= maxScroll - 4)
              return taskPoints.length - 1;
            return best;
          }

          placeAgent(taskPoints[0]);
          agentEl.style.display = "block";

          if (scrollEl._agentScrollHandler) {
            scrollEl.removeEventListener(
              "scroll",
              scrollEl._agentScrollHandler,
            );
          }
          if (scrollEl._agentIdleTimer) clearTimeout(scrollEl._agentIdleTimer);

          scrollEl._agentScrollHandler = function () {
            agentEl.classList.add("is-walking");
            placeAgent(taskPoints[nearestNodeIdx()]);
            clearTimeout(scrollEl._agentIdleTimer);
            scrollEl._agentIdleTimer = setTimeout(() => {
              agentEl.classList.remove("is-walking");
              placeAgent(taskPoints[nearestNodeIdx()]);
            }, 250);
          };

          scrollEl.addEventListener("scroll", scrollEl._agentScrollHandler, {
            passive: true,
          });
        }
      }
    }

    requestAnimationFrame(() => attemptDesktopRoadSVG(15));

    // Card click navigates directly to the work order
  }

  async function updateHomeDynamic(items) {
    const safe = Array.isArray(items) ? items : [];
    if (isCompactLayout()) {
      await renderMobileRoad(safe);
    } else {
      await renderRoadDashboard(safe);
    }
  }

  async function enforceHomeLayout() {
    // Re-render both roads so positions recalculate for the current container width.
    // try/catch is intentional: this is called before allWoItems is declared (temporal dead zone).
    let items = [];
    try {
      items = Array.isArray(allWoItems) ? allWoItems : [];
    } catch (e) {}
    await renderRoadDashboard(items);
    await renderMobileRoad(items);
  }

  updateHomeDate();
  updateHomeDynamic([]);
  // Resize: debounced re-render so road recalculates for new width
  let _resizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(_resizeTimer);
    _resizeTimer = setTimeout(enforceHomeLayout, 120);
  });

  /* ─── Mobile View Toggles ─── */

  /* ─── Sidebar collapse/expand ─── */
  const sidebarCollapse = $("sidebarCollapse"),
    sidebarExpand = $("sidebarExpand"),
    homeSidebarExpand = $("homeSidebarExpand"),
    appShell = document.querySelector(".app-shell");

  const collapseSidebar = () => {
    appShell.classList.add("sidebar-collapsed");
    updateGridLayout();
    // Wait for sidebar CSS transition (300ms) before re-rendering road
    setTimeout(enforceHomeLayout, 320);
    try {
      localStorage.setItem("fwo-sidebar", "collapsed");
    } catch (e) {}
  };

  const expandSidebar = () => {
    appShell.classList.remove("sidebar-collapsed");
    updateGridLayout();
    setTimeout(enforceHomeLayout, 320);
    try {
      localStorage.setItem("fwo-sidebar", "expanded");
    } catch (e) {}
  };

  if (sidebarCollapse)
    sidebarCollapse.addEventListener("click", collapseSidebar);
  if (sidebarExpand) sidebarExpand.addEventListener("click", expandSidebar);
  if (homeSidebarExpand)
    homeSidebarExpand.addEventListener("click", expandSidebar);

  // Mobile Back Button
  if ($("mobileBackBtn")) {
    $("mobileBackBtn").addEventListener("click", () => {
      document
        .querySelector(".app-shell")
        .classList.remove("mobile-detail-open");
    });
  }

  try {
    if (localStorage.getItem("fwo-sidebar") === "collapsed")
      appShell.classList.add("sidebar-collapsed");
  } catch (e) {}
  updateGridLayout();
  enforceHomeLayout();
  mountSharedThemePicker();

  /* Single resize handler replaces three separate listeners */
  window.addEventListener("resize", () => {
    updateGridLayout();
    mountSharedThemePicker();
    autoResizeClosureNote();
  });

  /* ─── Tab switching ─── */
  const tabStart = $("tabStart"),
    tabEnd = $("tabEnd"),
    panelStart = $("panelStart"),
    panelEnd = $("panelEnd");
  if (tabStart && tabEnd && panelStart && panelEnd) {
    tabStart.addEventListener("click", () => {
      tabStart.classList.add("active");
      tabEnd.classList.remove("active");
      panelStart.classList.add("active");
      panelEnd.classList.remove("active");
    });
    tabEnd.addEventListener("click", () => {
      tabEnd.classList.add("active");
      tabStart.classList.remove("active");
      panelEnd.classList.add("active");
      panelStart.classList.remove("active");
      autoResizeClosureNote();
    });
  }

  /* ─── API ─── */
  const BACKEND_URL = "http://localhost:3001";
  const N8N = "/webhook";
  const API = {
    startPack: N8N + "/fieldops/start-pack",
    endPack: N8N + "/fieldops/end-pack",
    workorders: BACKEND_URL + "/api/workorders",
    savePack: BACKEND_URL + "/api/packs",
    getPack: (id, t) => BACKEND_URL + `/api/packs/${id}/${t}`,
    state: (id) => BACKEND_URL + `/api/state/${id}`,
    login: BACKEND_URL + "/auth/login",
    me: BACKEND_URL + "/api/me",
    transcribe: BACKEND_URL + "/api/transcribe",
  };

  /* ─── DOM ─── */
  const woCardsContainer = $("woCardsContainer"),
    woLoadingMsg = $("woLoadingMsg"),
    woCountBadge = $("woCountBadge"),
    woFilterInput = $("woFilterInput"),
    btnRefreshWorklist = $("btnRefreshWorklist");
  const detailTitle = $("detailTitle"),
    btnCustomer = $("btnCustomer");
  const btnGenStart = $("btnGenStart"),
    btnExportStart = $("btnExportStart"),
    startLoading = $("startLoading"),
    startError = $("startError"),
    startContent = $("startContent"),
    startEmpty = $("startEmpty"),
    startAudit = $("startAudit"),
    startJsonToggle = $("startJsonToggle"),
    startJsonBody = $("startJsonBody"),
    startJsonPre = $("startJsonPre");
  const closureNote = $("closureNote"),
    btnGenEnd = $("btnGenEnd"),
    btnExportEnd = $("btnExportEnd"),
    endLoading = $("endLoading"),
    endError = $("endError"),
    endContent = $("endContent"),
    endEmpty = $("endEmpty"),
    endAudit = $("endAudit"),
    endJsonToggle = $("endJsonToggle"),
    endJsonBody = $("endJsonBody"),
    endJsonPre = $("endJsonPre");

  /* ─── State ─── */

  async function loadPack(woId, type) {
    const cached = localStorage.getItem(`fwo-${type}-pack-${woId}`);
    if (cached) return JSON.parse(cached);
    try {
      const res = await fetch(API.getPack(woId, type), {
        headers: authHeaders(),
      });
      if (!res.ok) return null;
      const { data } = await res.json();
      localStorage.setItem(`fwo-${type}-pack-${woId}`, JSON.stringify(data));
      return data;
    } catch (e) {
      return null;
    }
  }

  const woIndex = new Map();
  let allWoItems = [],
    selectedWoId = null,
    startPackData = null,
    endPackData = null;
  let workOrdersReqSeq = 0,
    startPackReqSeq = 0,
    endPackReqSeq = 0,
    nbaBlockCounter = 0,
    filterDebounceTimer = null;
  const REQUEST_TIMEOUT_MS = 120000;

  /* ─── Cache ─── */
  function setCacheItem(k, v) {
    try {
      localStorage.setItem("fwo-" + k, JSON.stringify(v));
    } catch (e) {}
  }
  function getCacheItem(k) {
    try {
      var r = localStorage.getItem("fwo-" + k);
      return r ? JSON.parse(r) : null;
    } catch (e) {
      return null;
    }
  }

  /* ─── Helpers ─── */
  function esc(s) {
    return String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  }
  function pretty(o) {
    return JSON.stringify(o, null, 2);
  }
  function safeUnwrap(d) {
    return Array.isArray(d) ? d[0] : d;
  }
  function downloadJSON(fn, o) {
    const b = new Blob([pretty(o)], { type: "application/json" });
    const u = URL.createObjectURL(b);
    const a = document.createElement("a");
    a.href = u;
    a.download = fn;
    a.click();
    URL.revokeObjectURL(u);
  }
  function setButtonLoading(btn, ld, lb) {
    if (ld) {
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner" style="border-color:rgba(255,255,255,0.3);border-top-color:#fff;width:14px;height:14px;"></span> Working…`;
    } else {
      btn.disabled = false;
      btn.textContent = lb;
    }
  }
  const showEl = (el) => {
    if (el && el.style) el.style.display = "";
  };
  const hideEl = (el) => {
    if (el && el.style) el.style.display = "none";
  };
  function nextNbaBlockId() {
    nbaBlockCounter = (nbaBlockCounter + 1) % 1000000;
    return `nba-${Date.now()}-${nbaBlockCounter}`;
  }
  async function fetchWithTimeout(
    url,
    options = {},
    timeoutMs = REQUEST_TIMEOUT_MS,
  ) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } catch (e) {
      if (e && e.name === "AbortError")
        throw new Error(
          `Request timed out after ${Math.round(timeoutMs / 1000)}s`,
        );
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  async function parseJSONResponse(res, label) {
    let payload;
    try {
      payload = await res.json();
    } catch (e) {
      throw new Error(`${label}: Invalid JSON response`);
    }
    if (!res.ok) {
      const msg =
        payload &&
        typeof payload === "object" &&
        (payload.message || payload.error)
          ? String(payload.message || payload.error)
          : `HTTP ${res.status}`;
      throw new Error(`${label}: ${msg}`);
    }
    return payload;
  }

  /* ─── Info tips ─── */
  const INFO = {
    jobDetails:
      "Core work order fields: job type, SLA priority, site location, and scheduled window.",
    asset: "Device or equipment being serviced — type, model, serial number.",
    issue:
      "What was reported by the customer, any notes, and site access details.",
    jobBrief:
      "A short, technician-friendly summary highlighting the problem, what has been tried, and key risks.",
    nba: "Ordered checklist of recommended diagnostic/repair steps.",
    carryList:
      "Advisory list of tools, parts, and consumables to bring on site.",
    closureExtract:
      "Structured fields extracted from the closure note: outcome, parts used, repeat visit.",
    findings: "What the technician observed or discovered on site.",
    actionsTaken: "Steps the technician actually performed during the visit.",
    testsResults: "Tests or measurements the technician ran and their results.",
    boSummary: "Clean, concise summary written for back-office staff.",
    repeatVisit: "Flagged when the job is not fully resolved.",
  };
  function infoTip(key) {
    const t = INFO[key];
    if (!t) return "";
    return `<span class="info-tip" tabindex="0" role="button" aria-label="Info" aria-expanded="false"><i>i</i><span class="info-bubble">${esc(t)}</span></span>`;
  }
  function closeInfoTips() {
    document.querySelectorAll(".info-tip.open").forEach((t) => {
      t.classList.remove("open");
      t.setAttribute("aria-expanded", "false");
    });
  }

  /* ─── Badge helpers ─── */
  function outcomeBadge(o) {
    const l = String(o || "")
      .toLowerCase()
      .replace(/\s+/g, "");
    const m = {
      resolved: "outcome-resolved",
      tempfix: "outcome-temp",
      unresolved: "outcome-unresolved",
      noaccess: "outcome-noaccess",
    };
    return `<span class="outcome-badge ${m[l] || "outcome-unknown"}">${esc(o || "unknown")}</span>`;
  }

  /* ─── JSON toggles ─── */
  function setupTgl(b, bd) {
    b.addEventListener("click", () => {
      b.classList.toggle("open");
      bd.classList.toggle("open");
    });
  }
  setupTgl(startJsonToggle, startJsonBody);
  setupTgl(endJsonToggle, endJsonBody);

  function autoResizeClosureNote() {
    if (!closureNote) return;
    if (closureNote.offsetParent === null) return;
    const rect = closureNote.getBoundingClientRect();
    const bottomGap = isCompactLayout() ? 110 : 36;
    const available = Math.floor(window.innerHeight - rect.top - bottomGap);
    const max = Math.max(140, available);
    closureNote.style.height = "auto";
    const next = Math.min(closureNote.scrollHeight, max);
    closureNote.style.height = `${Math.max(120, next)}px`;
    closureNote.style.overflowY =
      closureNote.scrollHeight > max ? "auto" : "hidden";
  }

  /* ═══ WORK ORDER CARDS ═══ */
  function renderWoCards(items) {
    woCardsContainer.innerHTML = "";
    if (!items.length) {
      woCardsContainer.innerHTML = `<div class="wo-loading-msg">No work orders found.</div>`;
      return;
    }
    const pc = { p1: "s-red", p2: "s-yellow", p3: "s-gray", p4: "s-green" };
    items.forEach((it, idx) => {
      const p = String(it.priority || "").toLowerCase();
      const card = document.createElement("div");
      const isActive = selectedWoId
        ? selectedWoId === it.workorderid
        : idx === 0;
      card.className =
        "wo-card" + (isActive ? " active" : "") + (p ? " wo-card--" + p : "");
      card.dataset.woId = it.workorderid;
      card.setAttribute("role", "button");
      card.setAttribute("tabindex", "0");
      card.setAttribute("aria-pressed", isActive ? "true" : "false");
      card.innerHTML = `<div class="wo-card-top"><span class="wo-id">${esc(it.workorderid)}</span></div>
        <div class="wo-card-title">${esc(it.jobtype || "Work Order")}</div>
        <div class="wo-card-subtitle">${esc(it.location || "—")}</div>
        <div class="wo-card-footer"><span class="wo-status-pill ${pc[p] || "s-gray"}">${esc(it.priority || "—")}</span><span class="wo-card-time">${esc(it.appointmentwindow || "")}</span></div>`;
      card.addEventListener("click", () => selectWO(it.workorderid));
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectWO(it.workorderid);
        }
      });
      woCardsContainer.appendChild(card);
    });
  }
  async function selectWO(id) {
    selectedWoId = id;
    document.querySelectorAll(".wo-card").forEach((c) => {
      const active = c.dataset.woId === id;
      c.classList.toggle("active", active);
      c.setAttribute("aria-pressed", active ? "true" : "false");
    });
    const r = woIndex.get(id);
    const badge = $("detailWoIdBadge");
    if (badge) badge.textContent = id;
    const titleText = r ? r.jobtype || "Work Order" : "Work Order";
    const isMobile = isCompactLayout();
    const isTablet = isMobile && window.innerWidth >= 768;
    detailTitle.textContent = titleText;
    document.querySelector(".top-bar-left").textContent =
      isMobile && !isTablet ? id : `Field Brief — ${id}`;
    // ── Priority banner ──
    (function () {
      let pb = $("priorityBanner");
      if (!pb) {
        pb = document.createElement("div");
        pb.id = "priorityBanner";
        pb.className = "priority-banner";
        const mc = document.querySelector(".main-content"),
          dc = document.querySelector(".detail-content");
        if (mc && dc) mc.insertBefore(pb, dc);
      }
      if (!r) {
        pb.classList.remove("visible");
        return;
      }
      const pv = String(r.priority || "").toLowerCase();
      const pc =
        pv.includes("p1") || pv.includes("urgent")
          ? "pb-p1"
          : pv.includes("p2")
            ? "pb-p2"
            : pv.includes("p3")
              ? "pb-p3"
              : "pb-p4";
      const clkSvg = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`;
      const locSvg = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`;
      const timePart = r.appointmentwindow
        ? `<span class="pb-sep">·</span><span class="pb-meta">${clkSvg} ${esc(r.appointmentwindow)}</span>`
        : "";
      const locPart = r.location
        ? `<span class="pb-sep">·</span><span class="pb-meta">${locSvg} ${esc(r.location)}</span>`
        : "";
      pb.innerHTML = `<span class="pb-pri ${pc}">${esc(r.priority || "—")}</span><span class="pb-type">${esc(r.jobtype || "Work Order")}</span>${timePart}${locPart}`;
      pb.classList.add("visible");
    })();
    if (btnCustomer) {
      btnCustomer.classList.add("is-visible");
      btnCustomer.disabled = false;
    }
    // Scroll main content to top when switching WOs to prevent perceived header shift
    document.querySelector(".main-content")?.scrollTo(0, 0);
    await restoreFromCache(id);

    // Switch to detail view on mobile (on tablet both panels are visible via CSS)
    if (isCompactLayout()) {
      document.querySelector(".app-shell").classList.add("mobile-detail-open");
    }
  }
  /* ─── Advanced Filtering Logic ─── */
  const btnFilterToggle = $("btnFilterToggle"),
    filterDropdown = $("filterDropdown"),
    btnApplyFilters = $("btnApplyFilters"),
    btnResetFilters = $("btnResetFilters"),
    filterDate = $("filterDate");

  btnFilterToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    filterDropdown.style.display =
      filterDropdown.style.display === "none" ? "block" : "none";
  });
  document.addEventListener("click", (e) => {
    if (!filterDropdown.contains(e.target) && e.target !== btnFilterToggle)
      filterDropdown.style.display = "none";
  });
  document.addEventListener("click", (e) => {
    const tip = e.target.closest(".info-tip");
    if (tip) {
      const isOpen = !tip.classList.contains("open");
      closeInfoTips();
      if (isOpen) {
        tip.classList.add("open");
        tip.setAttribute("aria-expanded", "true");
      }
    } else {
      closeInfoTips();
    }
  });
  document.addEventListener("keydown", (e) => {
    const tip = e.target.closest(".info-tip");
    if (!tip) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const isOpen = !tip.classList.contains("open");
      closeInfoTips();
      if (isOpen) {
        tip.classList.add("open");
        tip.setAttribute("aria-expanded", "true");
      }
    } else if (e.key === "Escape") {
      tip.classList.remove("open");
      tip.setAttribute("aria-expanded", "false");
    }
  });

  function normalizeDateKey(val) {
    if (!val) return "";
    /* ISO dates are already in the correct format — no need to re-parse and reconstruct */
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(val))) return String(val);
    const d = new Date(val);
    if (isNaN(d)) return "";
    const y = d.getFullYear(),
      mo = String(d.getMonth() + 1).padStart(2, "0"),
      da = String(d.getDate()).padStart(2, "0");
    return `${y}-${mo}-${da}`;
  }
  function extractDateKeysFromText(text) {
    const out = new Set();
    const s = String(text || "");
    // Match ISO dates: 2026-02-25
    const iso = s.match(/\b\d{4}-\d{2}-\d{2}\b/g) || [];
    iso.forEach((v) => out.add(v));
    // Match DD/MM/YYYY dates
    const dmy = s.match(/\b(\d{2})\/(\d{2})\/(\d{4})\b/g) || [];
    dmy.forEach((v) => {
      const p = v.split("/");
      out.add(`${p[2]}-${p[1]}-${p[0]}`);
    });
    // Match DD-MM-YYYY dates
    const dmy2 = s.match(/\b(\d{2})-(\d{2})-(\d{4})\b/g) || [];
    dmy2.forEach((v) => {
      const p = v.split("-");
      out.add(`${p[2]}-${p[1]}-${p[0]}`);
    });
    return out;
  }

  function applyAllFilters() {
    const q = woFilterInput.value.toLowerCase().trim();
    const dateVal = filterDate.value;
    const checkedPri = Array.from(
      document.querySelectorAll('input[name="priority"]:checked'),
    ).map((cb) => cb.value);

    let filtered = allWoItems;
    if (q)
      filtered = filtered.filter(
        (i) =>
          (i.workorderid || "").toLowerCase().includes(q) ||
          (i.jobtype || "").toLowerCase().includes(q) ||
          (i.location || "").toLowerCase().includes(q) ||
          (i.priority || "").toLowerCase().includes(q),
      );
    if (dateVal) {
      const dateKey = normalizeDateKey(dateVal);
      filtered = filtered.filter((i) =>
        extractDateKeysFromText(i.appointmentwindow || "").has(dateKey),
      );
    }
    if (checkedPri.length < 4)
      filtered = filtered.filter((i) =>
        checkedPri.includes(String(i.priority || "").toLowerCase()),
      );

    renderWoCards(filtered);
    if (
      filtered.length > 0 &&
      (!selectedWoId || !filtered.find((i) => i.workorderid === selectedWoId))
    )
      selectWO(filtered[0].workorderid);
  }

  woFilterInput.addEventListener("input", () => {
    clearTimeout(filterDebounceTimer);
    filterDebounceTimer = setTimeout(applyAllFilters, 120);
  });
  btnApplyFilters.addEventListener("click", () => {
    applyAllFilters();
    filterDropdown.style.display = "none";
  });
  btnResetFilters.addEventListener("click", () => {
    if (typeof calClearSelection === "function") calClearSelection();
    else filterDate.value = "";
    document
      .querySelectorAll('input[name="priority"]')
      .forEach((cb) => (cb.checked = true));
    woFilterInput.value = "";
    applyAllFilters();
  });

  // Instant filter on priority checkbox change
  document.querySelectorAll('input[name="priority"]').forEach((cb) => {
    cb.addEventListener("change", applyAllFilters);
  });

  // Instant filter on calendar date selection
  // calSelect() calls applyAllFilters() directly; change event covers native picks
  if (filterDate) {
    filterDate.addEventListener("change", applyAllFilters);
  }

  async function loadWorkOrders(preferredWoId = selectedWoId) {
    const reqSeq = ++workOrdersReqSeq;
    woLoadingMsg.style.display = "none";
    woCardsContainer.innerHTML = `<div class="wo-card-skeleton"><div class="sk-line" style="height:11px;width:45%;margin-bottom:8px;"></div><div class="sk-line" style="height:15px;width:75%;margin-bottom:6px;"></div><div class="sk-line" style="height:12px;width:55%;margin-bottom:10px;"></div><div class="sk-line" style="height:18px;width:35%;"></div></div><div class="wo-card-skeleton"><div class="sk-line" style="height:11px;width:40%;margin-bottom:8px;"></div><div class="sk-line" style="height:15px;width:80%;margin-bottom:6px;"></div><div class="sk-line" style="height:12px;width:50%;margin-bottom:10px;"></div><div class="sk-line" style="height:18px;width:28%;"></div></div><div class="wo-card-skeleton"><div class="sk-line" style="height:11px;width:50%;margin-bottom:8px;"></div><div class="sk-line" style="height:15px;width:65%;margin-bottom:6px;"></div><div class="sk-line" style="height:12px;width:60%;margin-bottom:10px;"></div><div class="sk-line" style="height:18px;width:32%;"></div></div>`;
    if (btnRefreshWorklist) {
      btnRefreshWorklist.disabled = true;
      btnRefreshWorklist.textContent = "…";
    }
    try {
      const res = await fetchWithTimeout(API.workorders);
      const data = await parseJSONResponse(res, "Work orders");
      if (reqSeq !== workOrdersReqSeq) return;
      const items = Array.isArray(data?.items) ? data.items : [];
      allWoItems = items;
      woIndex.clear();
      items.forEach((i) => woIndex.set(i.workorderid, i));
      updateHomeDynamic(items);
      if (!items.length) {
        woCountBadge.textContent = "0 orders";
        woCardsContainer.innerHTML = `<div class="wo-loading-msg">No work orders found.</div>`;
        selectedWoId = null;
        return;
      }
      woCountBadge.textContent = `Total ${items.length}`;
      renderWoCards(items);
      const targetId =
        preferredWoId && woIndex.has(preferredWoId)
          ? preferredWoId
          : items[0].workorderid;
      selectWO(targetId);
    } catch (err) {
      if (reqSeq !== workOrdersReqSeq) return;
      woCountBadge.textContent = "Error";
      woCardsContainer.innerHTML = `<div class="wo-loading-msg" style="color:var(--red);">Failed to load: ${esc(err.message || err)}</div>`;
      updateHomeDynamic([]);
    } finally {
      if (reqSeq === workOrdersReqSeq && btnRefreshWorklist) {
        btnRefreshWorklist.disabled = false;
        btnRefreshWorklist.textContent = "↻";
      }
    }
  }

  /* ─── Cache/Restore ─── */
  async function restoreFromCache(id) {
    if (!id) return;
    await restoreStartPack(id);
    await restoreEndPack(id);
    let state = await loadState(id);
    var cn = state.draft_closure_note || getCacheItem("closure-" + id);
    if (cn) closureNote.value = cn;
    else closureNote.value = "";
    autoResizeClosureNote();
    if (state.read_brief)
      setCacheItem("read-" + id, {
        brief: state.read_brief,
        nba: state.read_nba,
        carry: state.read_carry,
      });
    if (state.step_notes) setCacheItem("nba-notes-" + id, state.step_notes);
    if (state.completed_steps)
      setCacheItem("checks-" + id, state.completed_steps);
  }
  function showStartPack(data, id, src) {
    startPackData = data;
    setCacheItem("start-" + id, data);
    startContent.innerHTML = renderStartPack(data);
    showEl(startContent);
    hideEl(startEmpty);
    restoreNbaNotes(id);
    restoreNbaNotesUI(id);
    restoreCheckboxStates(id);
    var ref =
      data.work_order_ref ||
      (data.work_order_context && data.work_order_context.work_order_ref) ||
      id;
    var gen = data.generated_at || "";
    startAudit.innerHTML =
      "<strong>REF</strong> " +
      esc(ref) +
      " &nbsp;·&nbsp; <strong>GENERATED</strong> " +
      esc(gen) +
      ' &nbsp;·&nbsp; <em style="color:var(--brand-maroon);">' +
      src +
      "</em>";
    showEl(startAudit);
    startJsonPre.textContent = pretty(data);
    showEl(startJsonToggle);
    btnExportStart.disabled = false;
  }
  function clearStartPack() {
    startPackData = null;
    hideEl(startContent);
    showEl(startEmpty);
    hideEl(startAudit);
    hideEl(startJsonToggle);
    startJsonBody.classList.remove("open");
    startJsonToggle.classList.remove("open");
    btnExportStart.disabled = true;
  }
  function showEndPack(data, id, src) {
    endPackData = data;
    setCacheItem("end-" + id, data);
    endContent.innerHTML = renderEndPack(data);
    showEl(endContent);
    hideEl(endEmpty);
    var ref =
      data.work_order_ref ||
      (data.work_order_context && data.work_order_context.work_order_ref) ||
      id;
    var gen = data.generated_at || "";
    endAudit.innerHTML =
      "<strong>REF</strong> " +
      esc(ref) +
      " &nbsp;·&nbsp; <strong>GENERATED</strong> " +
      esc(gen) +
      ' &nbsp;·&nbsp; <em style="color:var(--brand-maroon);">' +
      src +
      "</em>";
    showEl(endAudit);
    endJsonPre.textContent = pretty(data);
    showEl(endJsonToggle);
    btnExportEnd.disabled = false;
  }
  function clearEndPack() {
    endPackData = null;
    hideEl(endContent);
    showEl(endEmpty);
    hideEl(endAudit);
    hideEl(endJsonToggle);
    endJsonBody.classList.remove("open");
    endJsonToggle.classList.remove("open");
    btnExportEnd.disabled = true;
  }
  async function restoreStartPack(id) {
    var c = await loadPack(id, "start");
    if (c) {
      showStartPack(c, id, "cached");
      return;
    }
    clearStartPack();
  }
  async function restoreEndPack(id) {
    var c = await loadPack(id, "end");
    if (c) {
      showEndPack(c, id, "cached");
      return;
    }
    clearEndPack();
  }

  /* ═══════════════════════════════════════════
     RENDER — START PACK (FieldBrief.ai design)
     ═══════════════════════════════════════════ */
  function renderStartPack(p) {
    const ctx = p.work_order_context || {},
      job = ctx.job || {},
      asset = ctx.asset || {},
      issue = ctx.issue || {};
    const brief = p.job_brief_pack || {},
      nba = p.next_best_action_pack || {},
      actions = Array.isArray(nba.next_best_actions)
        ? nba.next_best_actions
        : [];
    const co = p.carry_list_pack?.carry_list || p.carry_list_pack || {};
    const tC = co?.tools?.confirmed || [],
      tO = co?.tools?.optional || [],
      pC = co?.parts?.confirmed || [],
      pO = co?.parts?.optional || [],
      cC = co?.consumables?.confirmed || [],
      cO = co?.consumables?.optional || [];
    const bullets = Array.isArray(brief.bullets) ? brief.bullets : [];

    /* Shared chevron SVG — maroon, rotates on collapse */
    const chevron = `<span class="sc-chevron"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg></span>`;
    const chevronSm = `<span class="ic-chevron"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg></span>`;

    /* Shared inline SVG icons (replaces emojis + base64 PNG) */
    const svgFlag = `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" style="display:inline;vertical-align:middle;flex-shrink:0;" xmlns="http://www.w3.org/2000/svg"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
    const svgClock = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="display:inline;vertical-align:middle;flex-shrink:0;"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`;
    const svgCheckSm = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
    const ttsSvg = `<img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%231C1C1C' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolygon points='11 5 6 9 2 9 2 15 6 15 11 19 11 5'/%3E%3Cpath d='M19.07 4.93a10 10 0 0 1 0 14.14'/%3E%3Cpath d='M15.54 8.46a5 5 0 0 1 0 7.07'/%3E%3C/svg%3E" alt="Listen" class="voice-icon"/>`;

    /* Dynamic SVG Icons colored by brand maroon */
    const iconJob = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>`;
    const iconAsset = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>`;
    const iconIssue = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>`;
    const iconBrief = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="14 2 14 8 20 8"></polyline><path d="M16 22H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8l6 6v12a2 2 0 0 1-2 2z"></path><line x1="9" y1="15" x2="15" y2="15"></line></svg>`;

    /* Job Details + Asset — info-cards-row with collapsible info-cards */
    let h = `<div class="info-cards-row">
      <div class="info-card sc-id-job">
        <div class="info-card-header">${iconJob}<span class="info-card-title">JOB DETAILS ${infoTip("jobDetails")}</span>${chevronSm}</div>
        <div class="ic-body">
          <div class="d-row"><span class="d-row-label">Category</span><span class="d-row-value">${esc(job.job_type || ctx.jobtype || "—")}</span></div>
          <div class="d-row"><span class="d-row-label">Priority</span><span class="d-row-value"><span class="pri-badge pri-${getPriClass(job.priority || ctx.priority)}">${svgFlag} ${esc(job.priority || ctx.priority || "—")}</span></span></div>
          <div class="d-row"><span class="d-row-label">Location</span><span class="d-row-value">${esc(job.location || ctx.location || "—")}</span></div>
          <div class="d-row"><span class="d-row-label">Window</span><span class="d-row-value mono"><span class="d-badge">${svgClock} ${esc(job.appointment_window || ctx.appointmentwindow || "—")}</span></span></div>
        </div>
      </div>
      <div class="info-card sc-id-asset">
        <div class="info-card-header">${iconAsset}<span class="info-card-title">ASSET ${infoTip("asset")}</span>${chevronSm}</div>
        <div class="ic-body">
          <div class="d-row"><span class="d-row-label">Type</span><span class="d-row-value">${esc(asset.type || "—")}</span></div>
          <div class="d-row"><span class="d-row-label">Model</span><span class="d-row-value">${esc(asset.model || "—")}</span></div>
          <div class="d-row"><span class="d-row-label">Serial</span><span class="d-row-value mono">${esc(asset.serial_number || "—")}</span></div>
        </div>
      </div>
    </div>`;

    /* Issue */
    h += `<div class="section-card">
      <div class="section-header">${iconIssue}<span class="section-title">ISSUE ${infoTip("issue")}</span>${chevron}</div>
      <div class="section-body">
        <div class="d-row"><span class="d-row-label">Reported</span><span class="d-row-value issue-val">${esc(issue.issue_reported || "—")}</span></div>
        <div class="d-row"><span class="d-row-label">Customer notes</span><span class="d-row-value issue-val">${esc(issue.customer_notes || "—")}</span></div>
        <div class="d-row"><span class="d-row-label">Access</span><span class="d-row-value issue-val">${esc(issue.access_notes || "—")}</span></div>
      </div>
    </div>`;

    /* Job Brief — body collapses but footer (TTS + Read) always visible */
    const woIdForRead = ctx.workorderid || selectedWoId || "";
    const briefReadSt = getReadStatus(woIdForRead);
    const ttsBriefBtn = `<button class="btn btn-icon voice-btn tts-section-speak" data-tts-section="brief" title="Read brief aloud" style="margin-left:auto;">${ttsSvg}</button>`;
    const readBriefBtn = `<button class="section-read-btn ${briefReadSt.brief ? "is-read" : ""}" data-wo="${esc(woIdForRead)}" data-key="brief" title="Mark as reviewed">${svgCheckSm} Read</button>`;
    h += `<div class="section-card">
      <div class="section-header">${iconBrief}<span class="section-title">JOB BRIEF ${infoTip("jobBrief")}</span>${chevron}</div>
      <div class="section-body">
        ${brief.summary ? `<div class="job-brief-text"><p>${esc(brief.summary)}</p></div>` : ""}
        ${bullets.length ? `<ul class="job-brief-list">${bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}
      </div>
      <div class="sc-brief-footer">${ttsBriefBtn}${readBriefBtn}</div>
    </div>`;

    /* NBA */
    if (actions.length) {
      const bId = nextNbaBlockId();
      const iconNba = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right:6px;"><path d="M9 11l3 3L22 4"></path><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>`;
      const ttsNbaBtn = `<button class="btn btn-icon voice-btn tts-section-speak" data-tts-section="nba" title="Read actions aloud" style="margin-left:auto;">${ttsSvg}</button>`;
      const readNbaBtn = `<button class="section-read-btn ${briefReadSt.nba ? "is-read" : ""}" data-wo="${esc(woIdForRead)}" data-key="nba" title="Mark as reviewed">${svgCheckSm} Read</button>`;
      h += `<div class="section-card">
        <div class="section-header">${iconNba}<span class="section-title">NEXT BEST ACTIONS ${infoTip("nba")}</span>${chevron}</div>
        <div class="section-body">
          <div class="nba-progress-bar"><div class="nba-progress-track"><div class="nba-progress-fill" id="${bId}-fill"></div></div><div class="nba-progress-label" id="${bId}-label">0 / ${actions.length}</div></div>
          <div class="nba-list" id="${bId}-list">
            ${actions
              .map(
                (a, i) => `<div class="nba-item" id="${bId}-item-${i}">
              <span class="nba-circle" data-nba-block="${bId}" data-nba-total="${actions.length}" data-nba-idx="${i}"><svg class="check-icon" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M2 6l3 3 5-5" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
              <div style="flex:1;"><span class="nba-action">${esc(a.action)}</span>
                <div class="nba-toolbar">
                  <button class="nba-toggle-btn" data-target="${bId}-detail-${i}" type="button"><span class="toggle-arrow"><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 15 12 9 18"/></svg></span> Details</button>
                  <button class="nba-notes-btn" data-target="${bId}-notes-${i}" data-idx="${i}" data-block="${bId}" type="button"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg> Note</button>
                </div>
                <div class="nba-detail" id="${bId}-detail-${i}"><span><strong>Why:</strong> ${esc(a.why)}</span><span><strong>Expect:</strong> ${esc(a.expected_signal)}</span><span><strong>If not:</strong> ${esc(a.if_not)}</span></div>
                <div class="nba-notes-editor" id="${bId}-notes-${i}"><div class="nba-notes-inner"><textarea class="nba-notes-textarea" placeholder="Add a note…" data-block="${bId}" data-idx="${i}"></textarea><button class="nba-notes-save" data-block="${bId}" data-idx="${i}" type="button">Save</button></div></div>
                <div class="nba-saved-note" id="${bId}-saved-${i}"></div>
              </div>
            </div>`,
              )
              .join("")}
          </div>
        </div>
        <div class="sc-brief-footer">${ttsNbaBtn}${readNbaBtn}</div>
      </div>`;
    }

    /* Carry List */
    function carryUl(items) {
      if (!items || !items.length)
        return '<div class="none-listed">none listed</div>';
      return `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`;
    }
    const iconCarry = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right:6px;"><rect x="2" y="7" width="20" height="14" rx="2" ry="2"></rect><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"></path></svg>`;
    const ttsCarryBtn = `<button class="btn btn-icon voice-btn tts-section-speak" data-tts-section="carry" title="Read carry list aloud" style="margin-left:auto;">${ttsSvg}</button>`;
    const readCarryBtn = `<button class="section-read-btn ${briefReadSt.carry ? "is-read" : ""}" data-wo="${esc(woIdForRead)}" data-key="carry" title="Mark as reviewed">${svgCheckSm} Read</button>`;
    h += `<div class="section-card">
      <div class="section-header">${iconCarry}<span class="section-title">CARRY LIST ${infoTip("carryList")}</span>${chevron}</div>
      <div class="section-body">
        <div class="carry-list-grid">
          <div class="carry-col"><div class="carry-col-title">Tools</div>${carryUl(tC)}<div class="optional-label">Optional</div>${carryUl(tO)}</div>
          <div class="carry-col"><div class="carry-col-title">Parts</div>${carryUl(pC)}<div class="optional-label">Optional</div>${carryUl(pO)}</div>
          <div class="carry-col"><div class="carry-col-title">Consumables</div>${carryUl(cC)}<div class="optional-label">Optional</div>${carryUl(cO)}</div>
        </div>
      </div>
      <div class="sc-brief-footer">${ttsCarryBtn}${readCarryBtn}</div>
    </div>`;
    return h;
  }

  /* ═══════════════════════════════════════════
     RENDER — END PACK (FieldBrief.ai design)
     ═══════════════════════════════════════════ */
  function renderEndPack(p) {
    const ctx = p.work_order_context || {},
      job = ctx.job || {},
      asset = ctx.asset || {};
    const ce =
      p.closure_extraction?.closure_fields || p.closure_extraction || {};
    const findings = Array.isArray(ce.findings) ? ce.findings : [];
    const actionsTkn = Array.isArray(ce.actions_taken) ? ce.actions_taken : [];
    const tests = Array.isArray(ce.tests_and_results)
      ? ce.tests_and_results
      : [];
    const parts = Array.isArray(ce.parts_used) ? ce.parts_used : [];
    const summary = p.back_office_summary_pack?.summary || "";
    const kps = Array.isArray(p.back_office_summary_pack?.key_points)
      ? p.back_office_summary_pack.key_points
      : [];
    const repeatReq =
      p.repeat_visit?.required || ce.repeat_visit_required || "unknown";
    const repeatReason = p.repeat_visit?.reason || ce.repeat_visit_reason || "";

    const svgFlag = `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" style="display:inline;vertical-align:middle;flex-shrink:0;" xmlns="http://www.w3.org/2000/svg"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
    const svgClock = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="display:inline;vertical-align:middle;flex-shrink:0;"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`;

    /* Dynamic SVG Icons for End Pack colored by brand maroon */
    const iconJob = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>`;
    const iconAsset = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>`;

    const chevron = `<span class="sc-chevron"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg></span>`;
    const chevronSm = `<span class="ic-chevron"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg></span>`;

    /* Job Details + Asset */
    let h = `<div class="info-cards-row">
      <div class="info-card">
        <div class="info-card-header">${iconJob}<span class="info-card-title">JOB DETAILS ${infoTip("jobDetails")}</span>${chevronSm}</div>
        <div class="ic-body">
          <div class="d-row"><span class="d-row-label">Category</span><span class="d-row-value">${esc(job.job_type || "—")}</span></div>
          <div class="d-row"><span class="d-row-label">Priority</span><span class="d-row-value"><span class="pri-badge pri-${getPriClass(job.priority)}">${svgFlag} ${esc(job.priority || "—")}</span></span></div>
          <div class="d-row"><span class="d-row-label">Location</span><span class="d-row-value">${esc(job.location || "—")}</span></div>
          <div class="d-row"><span class="d-row-label">Window</span><span class="d-row-value mono"><span class="d-badge">${svgClock} ${esc(job.appointment_window || "—")}</span></span></div>
        </div>
      </div>
      <div class="info-card">
        <div class="info-card-header">${iconAsset}<span class="info-card-title">ASSET ${infoTip("asset")}</span>${chevronSm}</div>
        <div class="ic-body">
          <div class="d-row"><span class="d-row-label">Type</span><span class="d-row-value">${esc(asset.type || "—")}</span></div>
          <div class="d-row"><span class="d-row-label">Model</span><span class="d-row-value">${esc(asset.model || "—")}</span></div>
          <div class="d-row"><span class="d-row-label">Serial</span><span class="d-row-value mono">${esc(asset.serial_number || "—")}</span></div>
        </div>
      </div>
    </div>`;

    /* Additional Dynamic SVGs for End Pack */
    const iconClosure = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>`;
    const iconFindings = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>`;
    const iconActions = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"></path></svg>`;
    const iconTests = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2v7.31"></path><path d="M14 9.3V1.99"></path><path d="M8.5 2h7"></path><path d="M14 9.3a6.5 6.5 0 1 1-4 0"></path><path d="M5.52 16h12.96"></path></svg>`;
    const iconBoSummary = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--brand-maroon)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>`;

    /* Closure Extraction */
    h += `<div class="section-card">
      <div class="section-header">${iconClosure}<span class="section-title">CLOSURE EXTRACTION ${infoTip("closureExtract")}</span>${chevron}</div>
      <div class="section-body">
        <div class="d-row"><span class="d-row-label">Outcome</span><span class="d-row-value">${outcomeBadge(ce.outcome)}</span></div>
        <div class="d-row"><span class="d-row-label">Parts used</span><span class="d-row-value">${parts.length ? esc(parts.join(", ")) : "none"}</span></div>
      </div>
    </div>`;

    /* Findings */
    if (findings.length)
      h += `<div class="section-card"><div class="section-header">${iconFindings}<span class="section-title">FINDINGS ${infoTip("findings")}</span>${chevron}</div><div class="section-body"><ul class="job-brief-list">${findings.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div></div>`;
    /* Actions Taken */
    if (actionsTkn.length)
      h += `<div class="section-card"><div class="section-header">${iconActions}<span class="section-title">ACTIONS TAKEN ${infoTip("actionsTaken")}</span>${chevron}</div><div class="section-body"><ul class="job-brief-list">${actionsTkn.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div></div>`;
    /* Tests */
    if (tests.length)
      h += `<div class="section-card"><div class="section-header">${iconTests}<span class="section-title">TESTS & RESULTS ${infoTip("testsResults")}</span>${chevron}</div><div class="section-body"><ul class="job-brief-list">${tests.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div></div>`;
    /* Back Office Summary */
    if (summary)
      h += `<div class="section-card"><div class="section-header">${iconBoSummary}<span class="section-title">BACK OFFICE SUMMARY ${infoTip("boSummary")}</span>${chevron}</div><div class="section-body"><div class="job-brief-text"><p>${esc(summary)}</p></div>${kps.length ? `<ul class="job-brief-list">${kps.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}</div></div>`;

    /* Repeat Visit */
    if (String(repeatReq).toLowerCase() === "yes" || repeatReq === true)
      h += `<div class="repeat-callout"><div class="repeat-callout-title"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="display:inline;vertical-align:middle;margin-right:4px;"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg> Repeat Visit Required ${infoTip("repeatVisit")}</div><div class="repeat-callout-body">${esc(repeatReason || "Reason not specified.")}</div></div>`;
    return h;
  }

  /* ═══ GENERATE — START ═══ */
  btnGenStart.addEventListener("click", async () => {
    if (!selectedWoId) return;
    const woIdAtRequest = selectedWoId;
    const reqSeq = ++startPackReqSeq;
    hideEl(startContent);
    hideEl(startEmpty);
    hideEl(startAudit);
    hideEl(startJsonToggle);
    startJsonBody.classList.remove("open");
    startJsonToggle.classList.remove("open");
    startError.classList.remove("active");
    startLoading.classList.add("active");
    setButtonLoading(btnGenStart, true);
    btnExportStart.disabled = true;
    try {
      const res = await fetchWithTimeout(API.startPack, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workorderid: woIdAtRequest,
          domain_config: domainConfig,
        }),
      });
      const raw = await parseJSONResponse(res, "Start pack");
      if (reqSeq !== startPackReqSeq || selectedWoId !== woIdAtRequest) return;
      startPackData = safeUnwrap(raw) || {};
      setCacheItem("start-" + woIdAtRequest, startPackData);
      fetch(API.savePack, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          wo_id: woIdAtRequest,
          pack_type: "start",
          data: startPackData,
        }),
      }).catch(() => {});
      startContent.innerHTML = renderStartPack(startPackData);
      showEl(startContent);
      const ref =
        startPackData.work_order_ref ||
        startPackData.work_order_context?.work_order_ref ||
        woIdAtRequest;
      const gen = startPackData.generated_at || "";
      startAudit.innerHTML = `<strong>REF</strong> ${esc(ref)} &nbsp;·&nbsp; <strong>GENERATED</strong> ${esc(gen)}`;
      showEl(startAudit);
      startJsonPre.textContent = pretty(startPackData);
      showEl(startJsonToggle);
      btnExportStart.disabled = false;
    } catch (err) {
      if (reqSeq === startPackReqSeq) {
        startError.textContent = `Error: ${err.message || err}`;
        startError.classList.add("active");
      }
    } finally {
      if (reqSeq === startPackReqSeq) {
        startLoading.classList.remove("active");
        setButtonLoading(btnGenStart, false, "Generate Pack");
      }
    }
  });
  btnExportStart.addEventListener("click", () => {
    if (startPackData)
      downloadJSON(`${selectedWoId || "wo"}-start.json`, startPackData);
  });

  /* ═══ GENERATE — END ═══ */
  btnGenEnd.addEventListener("click", async () => {
    if (!selectedWoId) return;
    const woIdAtRequest = selectedWoId;
    const note = (closureNote.value || "").trim();
    if (!note) {
      endError.textContent =
        "Please paste or type a closure note before generating.";
      endError.classList.add("active");
      return;
    }
    const reqSeq = ++endPackReqSeq;
    hideEl(endContent);
    hideEl(endEmpty);
    hideEl(endAudit);
    hideEl(endJsonToggle);
    endJsonBody.classList.remove("open");
    endJsonToggle.classList.remove("open");
    endError.classList.remove("active");
    endLoading.classList.add("active");
    setButtonLoading(btnGenEnd, true);
    btnExportEnd.disabled = true;
    try {
      const res = await fetchWithTimeout(API.endPack, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workorderid: woIdAtRequest,
          tech_closure_note: note,
          nba_checklist: collectNBAState(),
          domain_config: domainConfig,
        }),
      });
      const raw = await parseJSONResponse(res, "End pack");
      if (reqSeq !== endPackReqSeq || selectedWoId !== woIdAtRequest) return;
      endPackData = safeUnwrap(raw) || {};
      setCacheItem("end-" + woIdAtRequest, endPackData);
      fetch(API.savePack, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          wo_id: woIdAtRequest,
          pack_type: "end",
          data: endPackData,
        }),
      }).catch(() => {});
      endContent.innerHTML = renderEndPack(endPackData);
      showEl(endContent);
      const rowIdx = allWoItems.findIndex(
        (i) => i && i.workorderid === woIdAtRequest,
      );
      if (rowIdx >= 0) {
        allWoItems[rowIdx].status = "completed";
        if (woIndex.has(woIdAtRequest))
          woIndex.set(woIdAtRequest, allWoItems[rowIdx]);
      }
      updateHomeDynamic(allWoItems);
      const ref =
        endPackData.work_order_ref ||
        endPackData.work_order_context?.work_order_ref ||
        woIdAtRequest;
      const gen = endPackData.generated_at || "";
      const rr =
        endPackData.repeat_visit?.required ||
        endPackData.closure_extraction?.closure_fields?.repeat_visit_required ||
        "—";
      endAudit.innerHTML = `<strong>REF</strong> ${esc(ref)} &nbsp;·&nbsp; <strong>GENERATED</strong> ${esc(gen)} &nbsp;·&nbsp; <strong>REPEAT</strong> ${esc(String(rr))}`;
      showEl(endAudit);
      endJsonPre.textContent = pretty(endPackData);
      showEl(endJsonToggle);
      btnExportEnd.disabled = false;
    } catch (err) {
      if (reqSeq === endPackReqSeq) {
        endError.textContent = `Error: ${err.message || err}`;
        endError.classList.add("active");
      }
    } finally {
      if (reqSeq === endPackReqSeq) {
        endLoading.classList.remove("active");
        setButtonLoading(btnGenEnd, false, "Generate Pack");
      }
    }
  });
  btnExportEnd.addEventListener("click", () => {
    if (endPackData)
      downloadJSON(`${selectedWoId || "wo"}-end.json`, endPackData);
  });

  /* ─── NBA Interaction (circle-based) ─── */
  const nbaNotesStore = new Map();
  function cacheNbaNotes(id) {
    var o = {};
    nbaNotesStore.forEach((v, k) => {
      o[k] = v;
    });
    setCacheItem("nba-notes-" + id, o);
    saveState(id, { step_notes: o });
  }
  function restoreNbaNotes(id) {
    var c = getCacheItem("nba-notes-" + id);
    if (!c) return;
    nbaNotesStore.clear();
    Object.keys(c).forEach((k) => nbaNotesStore.set(k, c[k]));
  }
  function restoreNbaNotesUI(id) {
    nbaNotesStore.forEach((nt, sk) => {
      var pp = sk.split("-");
      var ix = pp[pp.length - 1];
      var bI = pp.slice(0, pp.length - 1).join("-");
      var sE = document.getElementById(bI + "-saved-" + ix);
      var nB = document.querySelector(
        '.nba-notes-btn[data-block="' + bI + '"][data-idx="' + ix + '"]',
      );
      if (sE && nt) {
        sE.textContent = nt;
        sE.classList.add("visible");
      }
      if (nB && nt) nB.classList.add("has-note");
    });
  }
  function collectNBAState() {
    var cs = document.querySelectorAll(".nba-circle[data-nba-block]");
    if (!cs.length) return [];
    var r = [];
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i];
      var it = c.closest(".nba-item");
      var ae = it ? it.querySelector(".nba-action") : null;
      var at = ae ? ae.textContent.trim() : "";
      var bI = c.dataset.nbaBlock || "";
      var ix = c.dataset.nbaIdx || "";
      var sk = bI + "-" + ix;
      r.push({
        step: parseInt(ix, 10) + 1,
        action: at,
        completed: c.classList.contains("checked"),
        note: nbaNotesStore.get(sk) || "",
      });
    }
    return r;
  }

  /* NBA circle click */
  document.addEventListener("click", (e) => {
    const circle = e.target.closest(".nba-circle[data-nba-block]");
    if (circle) {
      e.preventDefault();
      circle.classList.toggle("checked");
      const item = circle.closest(".nba-item");
      if (circle.classList.contains("checked")) item.classList.add("checked");
      else item.classList.remove("checked");
      const bI = circle.dataset.nbaBlock,
        total = parseInt(circle.dataset.nbaTotal, 10);
      const list = document.getElementById(bI + "-list");
      if (!list) return;
      const done = list.querySelectorAll(".nba-circle.checked").length;
      const fill = document.getElementById(bI + "-fill"),
        label = document.getElementById(bI + "-label");
      if (fill) fill.style.width = (done / total) * 100 + "%";
      if (label) label.textContent = done + " / " + total;
      if (selectedWoId) setTimeout(() => cacheCheckboxStates(selectedWoId), 50);
      return;
    }
    /* Details toggle */
    var tb = e.target.closest(".nba-toggle-btn");
    if (tb) {
      e.preventDefault();
      var d = document.getElementById(tb.dataset.target);
      if (!d) return;
      d.classList.toggle("expanded");
      tb.classList.toggle("expanded");
      return;
    }
    /* Notes save */
    var sb = e.target.closest(".nba-notes-save");
    if (sb) {
      e.preventDefault();
      var bI2 = sb.dataset.block,
        ix2 = sb.dataset.idx;
      var ed = document.getElementById(bI2 + "-notes-" + ix2);
      var ta = ed ? ed.querySelector(".nba-notes-textarea") : null;
      var nt = (ta && ta.value ? ta.value : "").trim();
      var sK = bI2 + "-" + ix2;
      var sE = document.getElementById(bI2 + "-saved-" + ix2);
      var nB = document.querySelector(
        '.nba-notes-btn[data-block="' + bI2 + '"][data-idx="' + ix2 + '"]',
      );
      if (nt) {
        nbaNotesStore.set(sK, nt);
        if (sE) {
          sE.textContent = nt;
          sE.classList.add("visible");
        }
        if (nB) nB.classList.add("has-note");
      } else {
        nbaNotesStore.delete(sK);
        if (sE) {
          sE.textContent = "";
          sE.classList.remove("visible");
        }
        if (nB) nB.classList.remove("has-note");
      }
      if (ed) ed.classList.remove("open");
      if (selectedWoId) cacheNbaNotes(selectedWoId);
      return;
    }
    /* Notes toggle */
    var nb = e.target.closest(".nba-notes-btn");
    if (nb) {
      e.preventDefault();
      var t = document.getElementById(nb.dataset.target);
      if (!t) return;
      if (t.classList.contains("open")) t.classList.remove("open");
      else {
        t.classList.add("open");
        var ta2 = t.querySelector(".nba-notes-textarea");
        if (ta2) setTimeout(() => ta2.focus(), 100);
      }
      return;
    }
  });

  closureNote.addEventListener("input", () => {
    autoResizeClosureNote();
    if (selectedWoId) {
      setCacheItem("closure-" + selectedWoId, closureNote.value);
      saveState(selectedWoId, { draft_closure_note: closureNote.value });
    }
  });
  closureNote.addEventListener("paste", () =>
    setTimeout(autoResizeClosureNote, 0),
  );

  function cacheCheckboxStates(id) {
    var cs = document.querySelectorAll(".nba-circle[data-nba-block]");
    if (!cs.length) return;
    var s = [];
    for (var i = 0; i < cs.length; i++)
      s.push(cs[i].classList.contains("checked"));
    setCacheItem("checks-" + id, s);
    saveState(id, { completed_steps: s });
  }
  function restoreCheckboxStates(id) {
    var s = getCacheItem("checks-" + id);
    if (!s || !Array.isArray(s)) return;
    var cs = document.querySelectorAll(".nba-circle[data-nba-block]");
    for (var i = 0; i < cs.length && i < s.length; i++) {
      if (s[i]) {
        cs[i].classList.add("checked");
        var it = cs[i].closest(".nba-item");
        if (it) it.classList.add("checked");
      }
    }
    if (cs.length > 0) {
      var bI = cs[0].dataset.nbaBlock;
      var t = parseInt(cs[0].dataset.nbaTotal, 10) || cs.length;
      var d = 0;
      for (var j = 0; j < cs.length; j++)
        if (cs[j].classList.contains("checked")) d++;
      var f = document.getElementById(bI + "-fill");
      var l = document.getElementById(bI + "-label");
      if (f) f.style.width = (d / t) * 100 + "%";
      if (l) l.textContent = d + " / " + t;
    }
  }

  /* ─── Customer Modal ─── */
  const custModal = $("custModal"),
    custModalBody = $("custModalBody"),
    custModalClose = $("custModalClose");
  function formatTenure(since) {
    if (!since || since === "N/A") return "—";
    const s = new Date(since);
    if (isNaN(s)) return esc(since);
    const n = new Date();
    let y = n.getFullYear() - s.getFullYear(),
      m = n.getMonth() - s.getMonth();
    if (m < 0) {
      y--;
      m += 12;
    }
    if (y > 0 && m > 0) return `${y}y ${m}m`;
    if (y > 0) return `${y}y`;
    if (m > 0) return `${m}m`;
    return "< 1m";
  }
  function computeContractStatus(ed) {
    if (!ed || ed === "N/A") return { label: "N/A", cls: "" };
    const e = new Date(ed);
    if (isNaN(e)) return { label: esc(ed), cls: "" };
    const d = Math.ceil((e - new Date()) / 864e5);
    if (d < 0)
      return { label: `Expired ${Math.abs(d)}d ago`, cls: "cust-expiry-warn" };
    if (d <= 30) return { label: `${d}d remaining`, cls: "cust-expiry-warn" };
    if (d <= 90) return { label: `${d}d remaining`, cls: "" };
    return { label: `${d}d remaining`, cls: "cust-expiry-ok" };
  }
  function formatCurrencyINR(v) {
    const n = parseInt(v, 10);
    if (!n && n !== 0) return esc(v || "—");
    return "₹" + n.toLocaleString("en-IN");
  }
  function customerTypeClass(type) {
    const t = String(type || "")
      .trim()
      .toLowerCase();
    if (t === "residential") return "cust-type-residential";
    if (t === "enterprise") return "cust-type-enterprise";
    if (t === "smb") return "cust-type-smb";
    if (t === "infrastructure" || t === "infra") return "cust-type-infra";
    return "cust-type-unknown";
  }
  function getCustomerData(id) {
    const row = woIndex.get(id) || {};
    const pk =
      (startPackData &&
        startPackData.work_order_context &&
        startPackData.work_order_context.customer) ||
      (endPackData &&
        endPackData.work_order_context &&
        endPackData.work_order_context.customer) ||
      {};
    function pickKeys(keys) {
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const nu = k.replace(/_/g, "");
        const v = row[k] ?? row[nu] ?? pk[k] ?? pk[nu];
        if (v !== undefined && v !== null && String(v).trim() !== "") return v;
      }
      return "";
    }
    return {
      customer_id: pickKeys(["customer_id", "customerid", "id"]),
      name: pickKeys(["customer_name", "name", "customer"]),
      type: pickKeys(["customer_type", "type", "segment"]),
      contact_person: pickKeys(["contact_person", "contact_name", "contact"]),
      contact_phone: pickKeys(["contact_phone", "phone", "mobile"]),
      contact_email: pickKeys(["contact_email", "email"]),
      plan_name: pickKeys(["plan_name", "plan", "tariff_name"]),
      plan_speed: pickKeys(["plan_speed", "speed", "bandwidth"]),
      monthly_value: pickKeys(["monthly_value", "mrc", "monthly_charge"]),
      contract_end_date: pickKeys([
        "contract_end_date",
        "contract_end",
        "expiry_date",
      ]),
      tenure_since: pickKeys(["tenure_since", "customer_since", "since_date"]),
    };
  }
  function renderCustomerModal(id) {
    const c = getCustomerData(id);
    if (!(c.customer_id || c.name || c.contact_person))
      return `<div class="pack-empty" style="padding:32px 20px;"><div class="empty-icon">👤</div>No customer data available.<br/><span style="font-size:12px;color:var(--text-secondary);">Generate a pack first.</span></div>`;

    const exp = computeContractStatus(c.contract_end_date);
    const iconBilling = `<svg class="cust-section-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"></rect><line x1="2" y1="10" x2="22" y2="10"></line><line x1="7" y1="15" x2="7.01" y2="15"></line><line x1="12" y1="15" x2="12.01" y2="15"></line></svg>`;
    const iconPhone = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="opacity:0.6;"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path></svg>`;
    const iconEmail = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="opacity:0.6;"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22,6 12,13 2,6"></polyline></svg>`;

    const typeLabel = c.type || "Unknown";
    const typeClass = customerTypeClass(typeLabel);
    return `
      <!-- Profile Section -->
      <div class="cust-profile-row">
        <div class="cust-profile-info">
          <div class="cust-name-row">
            <div class="cust-name">${esc(c.name || "Unknown Customer")}</div>
            <span class="cust-type-badge ${typeClass}">${esc(typeLabel)}</span>
          </div>
          <div class="cust-id">${esc(c.customer_id || "—")}</div>
        </div>
      </div>

      <hr class="cust-divider">

      <!-- Tenure / Contract Timeline -->
      <div class="cust-timeline-info" style="margin-top:2px;">Since ${esc(c.tenure_since || "N/A")} <strong>(${formatTenure(c.tenure_since)})</strong></div>
      <div class="cust-timeline-info">Contract ends ${esc(c.contract_end_date || "N/A")} <span class="cust-countdown ${exp.cls.includes("warn") ? "warn" : ""}">(${exp.label})</span></div>

      <hr class="cust-divider">

      <!-- Contact Details -->
      <div class="cust-section-header">CONTACT DETAILS</div>
      <div class="cust-data-grid">
        <div class="cust-data-full" style="font-weight:700; font-size:14px; margin-bottom:4px;">
          ${esc(c.contact_person || c.name)}
        </div>
        
        <div class="cust-data-item">
          <span class="cust-data-label">${iconPhone} Phone</span>
          <span class="cust-data-value">${esc(c.contact_phone || "—")}</span>
        </div>
        <div class="cust-data-item">
          <span class="cust-data-label">${iconEmail} Email</span>
          <span class="cust-data-value">${esc(c.contact_email || "—")}</span>
        </div>
      </div>

      <hr class="cust-divider" style="margin-top:20px;">

      <!-- Planning & Billing -->
      <div class="cust-section-header">
        ${iconBilling} PLANNING & BILLING
      </div>
      <div class="cust-data-grid">
        <div class="cust-data-item"><span class="cust-data-label">Plan</span><span class="cust-data-value">${esc(c.plan_name || "—")}</span></div>
        <div class="cust-data-item"><span class="cust-data-label">Speed</span><span class="cust-data-value">${esc(c.plan_speed || "—")}</span></div>
        <div class="cust-data-item"><span class="cust-data-label">Monthly Value</span><span class="cust-data-value" style="font-weight:700;">${formatCurrencyINR(c.monthly_value)}</span></div>
        <div class="cust-data-item"><span class="cust-data-label">Contract End</span><span class="cust-data-value">${esc(c.contract_end_date || "—")}</span></div>
      </div>
    `;
  }
  btnCustomer.addEventListener("click", () => {
    if (!selectedWoId) return;
    custModalBody.innerHTML = renderCustomerModal(selectedWoId);
    custModal.classList.add("open");
  });
  custModalClose.addEventListener("click", () =>
    custModal.classList.remove("open"),
  );
  custModal.addEventListener("click", (e) => {
    if (e.target === custModal) custModal.classList.remove("open");
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && custModal.classList.contains("open"))
      custModal.classList.remove("open");
  });

  /* ═══════════════════════════════════════════
     VOICE — TTS (Read Section Aloud)
     Uses Web Speech API SpeechSynthesis.
     Individual speaker buttons on Brief, NBA, Carry.
     ═══════════════════════════════════════════ */
  const ttsSynth = window.speechSynthesis || null;
  let ttsActiveBtn = null;

  function ttsGetSectionText(section) {
    if (!startPackData) return "";
    if (section === "brief") {
      const brief = startPackData.job_brief_pack || {};
      let t = "";
      if (brief.summary) t += brief.summary + ". ";
      if (Array.isArray(brief.bullets) && brief.bullets.length)
        t += brief.bullets.join(". ") + ".";
      return t.trim() || "No brief content available.";
    }
    if (section === "nba") {
      const nba = startPackData.next_best_action_pack || {};
      const actions = Array.isArray(nba.next_best_actions)
        ? nba.next_best_actions
        : [];
      if (!actions.length) return "No actions available.";
      return (
        actions.map((a, i) => `Step ${i + 1}: ${a.action}`).join(". ") + "."
      );
    }
    if (section === "carry") {
      const co =
        startPackData.carry_list_pack?.carry_list ||
        startPackData.carry_list_pack ||
        {};
      const items = [
        ...(co?.tools?.confirmed || []),
        ...(co?.parts?.confirmed || []),
        ...(co?.consumables?.confirmed || []),
      ];
      if (!items.length) return "No carry list items.";
      return "Carry list. Bring: " + items.join(", ") + ".";
    }
    return "";
  }

  function ttsStop() {
    if (ttsSynth) ttsSynth.cancel();
    if (ttsActiveBtn) {
      ttsActiveBtn.classList.remove("speaking");
      ttsActiveBtn = null;
    }
  }

  function ttsSpeakSection(btn, section) {
    // If same button clicked while speaking, stop
    if (ttsActiveBtn === btn) {
      ttsStop();
      return;
    }
    ttsStop();
    const text = ttsGetSectionText(section);
    if (!text || !ttsSynth) return;

    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 0.95;
    utter.pitch = 1.0;
    utter.lang = "en-US";
    const voices = ttsSynth.getVoices();
    const preferred =
      voices.find(
        (v) => v.name.includes("Google") && v.lang.startsWith("en"),
      ) ||
      voices.find((v) => v.lang.startsWith("en") && v.localService) ||
      voices.find((v) => v.lang.startsWith("en"));
    if (preferred) utter.voice = preferred;

    ttsActiveBtn = btn;
    btn.classList.add("speaking");
    utter.onend = () => {
      if (ttsActiveBtn === btn) ttsStop();
    };
    utter.onerror = () => {
      if (ttsActiveBtn === btn) ttsStop();
    };
    ttsSynth.speak(utter);
  }

  // Delegated click for TTS buttons (they are rendered dynamically)
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".tts-section-speak");
    if (!btn) return;
    e.preventDefault();
    const section = btn.dataset.ttsSection;
    if (section) ttsSpeakSection(btn, section);
  });

  // Load voices (some browsers load async)
  if (ttsSynth && ttsSynth.onvoiceschanged !== undefined) {
    ttsSynth.onvoiceschanged = () => ttsSynth.getVoices();
  }

  /* ═══════════════════════════════════════════
     VOICE — STT (Dual-Layer Dictation)
     Layer 1: Browser SpeechRecognition for live interim text (if available)
     Layer 2: Groq Whisper for accurate batched transcription (12s chunks)
     Fallback: If browser STT unavailable, Groq-only with 12s batches.
     ═══════════════════════════════════════════ */
  const btnSttClosure = $("btnSttClosure");
  const sttLiveIndicator = $("sttLiveIndicator");
  const sttLiveText = $("sttLiveText");

  // STT proxied through /api/transcribe — Groq key lives in Vercel env var, never in browser
  const GROQ_STT_URL = API.transcribe;
  const CHUNK_MS = 3000;
  const GROQ_BATCH_COUNT = 4;

  let sttStream = null;
  let sttIsRecording = false;
  let sttSessionId = 0;
  let sttPendingGroq = 0;
  let sttBaseText = "";
  let sttFinalText = "";
  let sttInterimText = "";
  let sttBrowserSTTActive = false;
  let sttBrowserRec = null;
  let sttDotInterval = null;

  const setSttIndicator = (text, state) => {
    if (sttLiveIndicator) {
      sttLiveIndicator.classList.remove("listening", "done", "error");
      if (state) sttLiveIndicator.classList.add(state);
    }
    if (sttLiveText) sttLiveText.textContent = text || "";
  };

  function sttRender() {
    const parts = [sttBaseText, sttFinalText, sttInterimText].filter(Boolean);
    closureNote.value = parts.join(" ").trim();
    closureNote.style.height = "auto";
    closureNote.style.height = Math.max(120, closureNote.scrollHeight) + "px";
    if (selectedWoId) {
      setCacheItem("closure-" + selectedWoId, closureNote.value);
      saveState(selectedWoId, { draft_closure_note: closureNote.value });
    }
  }

  // ── LAYER 1: Browser interim speech ──
  const BrowserSpeechRec =
    window.SpeechRecognition || window.webkitSpeechRecognition;

  function startBrowserSTT() {
    if (!BrowserSpeechRec) return;
    try {
      sttBrowserRec = new BrowserSpeechRec();
      sttBrowserRec.continuous = true;
      sttBrowserRec.interimResults = true;
      sttBrowserRec.lang = "en-US";
      sttBrowserRec.onresult = (event) => {
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (!event.results[i].isFinal)
            interim += event.results[i][0].transcript;
        }
        sttInterimText = interim.trim();
        sttRender();
      };
      sttBrowserRec.onerror = () => {
        sttBrowserSTTActive = false;
        sttBrowserRec = null;
        console.log(
          "[STT] Layer 1 FAILED — browser STT blocked (ad blocker?). Using Groq-only mode.",
        );
      };
      sttBrowserRec.onend = () => {
        if (sttIsRecording && sttBrowserSTTActive && sttBrowserRec) {
          try {
            sttBrowserRec.start();
          } catch (e) {
            sttBrowserSTTActive = false;
          }
        }
      };
      sttBrowserRec.start();
      sttBrowserSTTActive = true;
      console.log("[STT] Layer 1 ACTIVE — browser speech recognition working");
    } catch (e) {
      sttBrowserSTTActive = false;
      sttBrowserRec = null;
    }
  }

  function stopBrowserSTT() {
    sttBrowserSTTActive = false;
    if (sttBrowserRec) {
      try {
        sttBrowserRec.stop();
      } catch (e) {}
      sttBrowserRec = null;
    }
    sttInterimText = "";
  }

  // ── LAYER 2: Groq batched transcription ──
  async function groqTranscribeBatch(blob, sessionId, batchNum) {
    if (!blob || blob.size < 4000) return;
    sttPendingGroq++;
    setSttIndicator("Transcribing…", "listening");
    try {
      const form = new FormData();
      form.append("file", blob, "batch-" + batchNum + ".wav");
      form.append("model", "whisper-large-v3-turbo");
      form.append("language", "en");
      form.append("response_format", "json");

      const headers = authHeaders();
      delete headers["Content-Type"]; // Let browser set multipart/form-data
      const res = await fetch(GROQ_STT_URL, {
        headers,

        method: "POST",

        body: form,
      });
      if (!res.ok) {
        if (res.status === 400) return;
        const errBody = await res.text().catch(() => "");
        throw new Error("Groq " + res.status + ": " + (errBody || "failed"));
      }
      const data = await res.json();
      if (sessionId !== sttSessionId) return;
      const txt = (data.text || "").trim();
      if (!txt) return;
      sttFinalText += (sttFinalText ? " " : "") + txt;
      sttInterimText = "";
      sttRender();
      const words = sttFinalText.trim().split(/\s+/).length;
      console.log(
        "[STT] Layer 2 — Groq batch " +
          batchNum +
          ' returned: "' +
          txt.slice(0, 60) +
          (txt.length > 60 ? "…" : "") +
          '" (' +
          words +
          " total words)",
      );
      setSttIndicator(words + " words captured", "listening");
    } catch (err) {
      if (sessionId !== sttSessionId) return;
      const msg = err.message || String(err);
      setSttIndicator(
        msg.includes("401") ? "Invalid API key" : "Error: " + msg,
        "error",
      );
    } finally {
      sttPendingGroq = Math.max(0, sttPendingGroq - 1);
      if (!sttIsRecording && sttPendingGroq === 0) {
        setSttIndicator(sttFinalText ? "Done" : "", sttFinalText ? "done" : "");
        stopListeningDots();
      }
    }
  }

  // ── RECORDING: Record 12s, convert to WAV, send to Groq ──
  const GROQ_BATCH_MS = CHUNK_MS * GROQ_BATCH_COUNT; // 12 seconds

  // Convert audio blob to WAV using Web Audio API (reliable format for Whisper)
  async function blobToWav(blob) {
    const arrayBuffer = await blob.arrayBuffer();
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);

    // Downsample to 16kHz mono (optimal for Whisper)
    const sampleRate = 16000;
    const offlineCtx = new OfflineAudioContext(
      1,
      audioBuffer.duration * sampleRate,
      sampleRate,
    );
    const source = offlineCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(offlineCtx.destination);
    source.start();
    const rendered = await offlineCtx.startRendering();
    audioCtx.close();

    // Encode WAV
    const pcm = rendered.getChannelData(0);
    const wavBuffer = new ArrayBuffer(44 + pcm.length * 2);
    const view = new DataView(wavBuffer);
    // WAV header
    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++)
        view.setUint8(offset + i, str.charCodeAt(i));
    };
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + pcm.length * 2, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, pcm.length * 2, true);
    // PCM samples
    let offset = 44;
    for (let i = 0; i < pcm.length; i++) {
      const s = Math.max(-1, Math.min(1, pcm[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
    return new Blob([wavBuffer], { type: "audio/wav" });
  }

  function recordOneChunk(stream, durationMs) {
    return new Promise((resolve) => {
      const mt = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
      const rec = mt
        ? new MediaRecorder(stream, { mimeType: mt })
        : new MediaRecorder(stream);
      const parts = [];
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) parts.push(e.data);
      };
      rec.onstop = () => {
        resolve(
          parts.length ? new Blob(parts, { type: mt || "audio/webm" }) : null,
        );
      };
      rec.start();
      setTimeout(() => {
        if (rec.state !== "inactive") {
          try {
            rec.stop();
          } catch (e) {
            resolve(null);
          }
        } else resolve(null);
      }, durationMs);
    });
  }

  async function sttRecordingLoop(stream, sessionId) {
    let batchNum = 0;
    while (sttIsRecording && sessionId === sttSessionId) {
      batchNum++;
      const rawBlob = await recordOneChunk(stream, GROQ_BATCH_MS);
      if (!rawBlob || rawBlob.size < 1000) continue;

      // Convert to WAV before sending — eliminates webm container issues
      let wavBlob;
      try {
        wavBlob = await blobToWav(rawBlob);
      } catch (e) {
        console.log(
          "[STT] WAV conversion failed, sending raw webm:",
          e.message,
        );
        wavBlob = rawBlob; // fallback to raw webm
      }

      if (!sttIsRecording || sessionId !== sttSessionId) {
        if (wavBlob && wavBlob.size >= 2000)
          groqTranscribeBatch(wavBlob, sessionId, batchNum);
        break;
      }
      if (wavBlob && wavBlob.size >= 2000)
        groqTranscribeBatch(wavBlob, sessionId, batchNum);
    }
  }

  function sttStopAll() {
    sttIsRecording = false;
    stopBrowserSTT();
    if (sttStream) {
      sttStream.getTracks().forEach((t) => t.stop());
      sttStream = null;
    }
    stopListeningDots();
    btnSttClosure.classList.remove("recording");
    btnSttClosure.querySelector(".voice-label").textContent = "Dictate";
  }

  function startListeningDots() {
    if (sttDotInterval) return;
    let dots = 0;
    sttDotInterval = setInterval(() => {
      dots = (dots + 1) % 4;
      if (sttIsRecording && sttPendingGroq === 0) {
        const w = (sttFinalText + " " + sttInterimText)
          .trim()
          .split(/\s+/)
          .filter(Boolean).length;
        setSttIndicator(
          w > 0 ? w + " words" : "Listening" + ".".repeat(dots),
          "listening",
        );
      }
    }, 400);
  }
  function stopListeningDots() {
    if (sttDotInterval) {
      clearInterval(sttDotInterval);
      sttDotInterval = null;
    }
  }

  if (
    btnSttClosure &&
    closureNote &&
    navigator.mediaDevices &&
    window.MediaRecorder
  ) {
    btnSttClosure.addEventListener("click", async () => {
      if (sttIsRecording) {
        sttIsRecording = false;
        sttStopAll();
        if (sttPendingGroq > 0) setSttIndicator("Finalizing…", "listening");
        else
          setSttIndicator(
            sttFinalText ? "Done" : "",
            sttFinalText ? "done" : "",
          );
        return;
      }
      try {
        sttStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        setSttIndicator("Mic blocked", "error");
        return;
      }
      sttSessionId++;
      sttPendingGroq = 0;
      sttFinalText = "";
      sttInterimText = "";
      sttBaseText = (closureNote.value || "").trim();
      sttIsRecording = true;
      btnSttClosure.classList.add("recording");
      btnSttClosure.querySelector(".voice-label").textContent = "Stop";
      setSttIndicator("Listening…", "listening");
      startListeningDots();
      startBrowserSTT();
      sttRecordingLoop(sttStream, sttSessionId);
    });
  } else if (btnSttClosure) {
    btnSttClosure.disabled = true;
    setSttIndicator("Unavailable", "error");
  }

  /* ═══════════════════════════════════════════
     Custom Calendar Picker
     ═══════════════════════════════════════════ */
  const calTrigger = $("calTrigger"),
    calPopup = $("calPopup"),
    calLabel = $("calLabel"),
    calClear = $("calClear");
  const calMonthYear = $("calMonthYear"),
    calDays = $("calDays"),
    calPrev = $("calPrev"),
    calNext = $("calNext"),
    calToday = $("calToday");
  const filterDateHidden = $("filterDate");
  let calViewDate = new Date();
  let calSelectedDate = null;
  const MONTH_NAMES = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  const DAY_NAMES_SHORT = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

  function renderCalendarGrid(monthYearEl, daysEl, viewDate, selectedDate) {
    const year = viewDate.getFullYear(),
      month = viewDate.getMonth();
    monthYearEl.textContent = MONTH_NAMES[month] + " " + year;
    let firstDay = new Date(year, month, 1).getDay();
    firstDay = firstDay === 0 ? 6 : firstDay - 1;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const daysInPrev = new Date(year, month, 0).getDate();
    const today = new Date();
    const todayStr =
      today.getFullYear() +
      "-" +
      String(today.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(today.getDate()).padStart(2, "0");
    const selStr = selectedDate || "";
    let html = "";
    for (let i = firstDay - 1; i >= 0; i--) {
      html +=
        '<button class="cal-day outside" type="button" data-date="">' +
        (daysInPrev - i) +
        "</button>";
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr =
        year +
        "-" +
        String(month + 1).padStart(2, "0") +
        "-" +
        String(d).padStart(2, "0");
      const cls = ["cal-day"];
      if (dateStr === todayStr) cls.push("today");
      if (dateStr === selStr) cls.push("selected");
      html +=
        '<button class="' +
        cls.join(" ") +
        '" type="button" data-date="' +
        dateStr +
        '">' +
        d +
        "</button>";
    }
    const totalCells = firstDay + daysInMonth;
    const remaining = totalCells % 7 === 0 ? 0 : 7 - (totalCells % 7);
    for (let d = 1; d <= remaining; d++) {
      html +=
        '<button class="cal-day outside" type="button" data-date="">' +
        d +
        "</button>";
    }
    daysEl.innerHTML = html;
  }

  function calRender() {
    renderCalendarGrid(calMonthYear, calDays, calViewDate, calSelectedDate);
  }

  function calSelect(dateStr) {
    if (!dateStr) return;
    calSelectedDate = dateStr;
    filterDateHidden.value = dateStr;
    const parts = dateStr.split("-");
    calLabel.textContent =
      MONTH_NAMES[parseInt(parts[1], 10) - 1] +
      " " +
      parseInt(parts[2], 10) +
      ", " +
      parts[0];
    calClear.style.display = "";
    calPopup.classList.remove("open");
    calRender();
    applyAllFilters();
  }

  function calClearSelection() {
    calSelectedDate = null;
    filterDateHidden.value = "";
    calLabel.textContent = "Select date";
    calClear.style.display = "none";
    calRender();
    applyAllFilters();
  }

  if (calTrigger && calPopup) {
    // calPopup is inside filter-dropdown which is inside the overflow:auto
    // worklist-panel — the popup gets clipped on both web and mobile.
    // Move it to document.body with position:fixed on first open.
    let _calMoved = false;
    function ensureCalOnBody() {
      if (_calMoved) return;
      _calMoved = true;
      document.body.appendChild(calPopup);
      calPopup.style.position = "fixed";
      calPopup.style.zIndex = "9999";
    }
    function positionCalPopup() {
      const rect = calTrigger.getBoundingClientRect();
      const popW = 260;
      let left = rect.right - popW;
      if (left < 8) left = 8;
      // Flip above trigger if not enough space below
      const popH = 320; // approximate calendar height
      let top = rect.bottom + 6;
      if (top + popH > window.innerHeight - 8) top = rect.top - popH - 6;
      calPopup.style.top = top + "px";
      calPopup.style.left = left + "px";
      calPopup.style.right = "auto";
    }

    calTrigger.addEventListener("click", (e) => {
      if (e.target === calClear || e.target.closest(".cal-clear")) {
        e.stopPropagation();
        calClearSelection();
        return;
      }
      ensureCalOnBody();
      positionCalPopup();
      calPopup.classList.toggle("open");
      if (calPopup.classList.contains("open")) calRender();
    });

    calPrev.addEventListener("click", () => {
      calViewDate.setMonth(calViewDate.getMonth() - 1);
      calRender();
    });
    calNext.addEventListener("click", () => {
      calViewDate.setMonth(calViewDate.getMonth() + 1);
      calRender();
    });
    calToday.addEventListener("click", () => {
      calViewDate = new Date();
      calSelect(
        new Date().getFullYear() +
          "-" +
          String(new Date().getMonth() + 1).padStart(2, "0") +
          "-" +
          String(new Date().getDate()).padStart(2, "0"),
      );
    });

    calDays.addEventListener("click", (e) => {
      const btn = e.target.closest(".cal-day");
      if (!btn || btn.classList.contains("outside") || !btn.dataset.date)
        return;
      calSelect(btn.dataset.date);
    });

    // Close on outside click (calPopup may be on body so check it directly too)
    document.addEventListener("click", (e) => {
      if (!e.target.closest("#calWrapper") && !e.target.closest("#calPopup")) {
        calPopup.classList.remove("open");
      }
    });

    calRender();
  }

  /* ─── Section Read Buttons (in work order detail) ─── */
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".section-read-btn");
    if (!btn) return;
    e.stopPropagation();
    const woId = btn.dataset.wo;
    const key = btn.dataset.key;
    if (!woId || !key) return;
    const current = getReadStatus(woId);
    const newVal = !current[key];
    setReadStatus(woId, key, newVal);
    btn.classList.toggle("is-read", newVal);
    if (activeCalloutWoId === woId) {
      const cardEl = document.querySelector(
        `.rd-wo-card[data-wo-id="${CSS.escape(woId)}"]`,
      );
      if (cardEl) showCallout(woId, cardEl);
    }
  });

  /* ─── Collapsible section-cards — mobile only, desktop always open ─── */
  document.addEventListener("click", (e) => {
    if (!isCompactLayout()) return; // desktop: sections always expanded

    // section-card toggle (header click, not TTS/read buttons)
    const header = e.target.closest(".section-header");
    if (header) {
      if (
        e.target.closest(
          ".voice-btn, .section-read-btn, .info-tip, .nba-circle, .nba-toggle-btn, .nba-notes-btn",
        )
      )
        return;
      e.stopPropagation();
      const card = header.closest(".section-card");
      if (card) card.classList.toggle("sc-collapsed");
      return;
    }
    // info-card toggle (header click)
    const icHeader = e.target.closest(".info-card-header");
    if (icHeader) {
      if (e.target.closest(".info-tip")) return;
      e.stopPropagation();
      const card = icHeader.closest(".info-card");
      if (card) card.classList.toggle("ic-collapsed");
    }
  });

  /* ─── Home Date Picker ─── */
  const rdCalTrigger = $("rdCalTrigger"),
    rdCalPopup = $("rdCalPopup"),
    rdCalLabel = $("rdCalLabel"),
    rdCalClear = $("rdCalClear");
  const rdCalMonthYear = $("rdCalMonthYear"),
    rdCalDays = $("rdCalDays"),
    rdCalPrev = $("rdCalPrev"),
    rdCalNext = $("rdCalNext"),
    rdCalToday = $("rdCalToday");
  let rdCalViewDate = new Date();

  function rdCalRender() {
    if (!rdCalMonthYear || !rdCalDays) return;
    renderCalendarGrid(
      rdCalMonthYear,
      rdCalDays,
      rdCalViewDate,
      rdSelectedDate,
    );
  }

  async function rdCalSelect(dateStr) {
    if (!dateStr) return;
    rdSelectedDate = dateStr;
    const parts = dateStr.split("-");
    if (rdCalLabel)
      rdCalLabel.textContent =
        MONTH_NAMES[parseInt(parts[1], 10) - 1] +
        " " +
        parseInt(parts[2], 10) +
        ", " +
        parts[0];
    if (rdCalClear) rdCalClear.style.display = "";
    if (rdCalPopup) rdCalPopup.classList.remove("open");
    // Update the header date display
    const rdDate = $("rdDate");
    if (rdDate) rdDate.textContent = parts[2] + "." + parts[1] + "." + parts[0];
    // Update headline prefix only — don't rebuild innerHTML (avoids DOM node churn & cursor flash)
    const rdHeadline = document.querySelector(".rd-headline");
    if (rdHeadline) {
      const todayStr =
        new Date().getFullYear() +
        "-" +
        String(new Date().getMonth() + 1).padStart(2, "0") +
        "-" +
        String(new Date().getDate()).padStart(2, "0");
      const prefix = dateStr === todayStr ? "Today you have " : "You have ";
      if (
        rdHeadline.firstChild &&
        rdHeadline.firstChild.nodeType === Node.TEXT_NODE
      ) {
        rdHeadline.firstChild.textContent = prefix;
      }
    }
    rdCalRender();
    await renderRoadDashboard(allWoItems);
  }

  async function rdCalClearSelection() {
    rdSelectedDate = null;
    if (rdCalLabel) rdCalLabel.textContent = "Today";
    if (rdCalClear) rdCalClear.style.display = "none";
    // Reset to today's date display
    updateHomeDate();
    // Reset headline prefix only — keep the <span> intact to avoid cursor flash
    const rdHeadline = document.querySelector(".rd-headline");
    if (rdHeadline) {
      if (
        rdHeadline.firstChild &&
        rdHeadline.firstChild.nodeType === Node.TEXT_NODE
      ) {
        rdHeadline.firstChild.textContent = "Today you have ";
      }
    }
    rdCalRender();
    await renderRoadDashboard(allWoItems);
  }

  if (rdCalTrigger && rdCalPopup) {
    rdCalTrigger.addEventListener("click", (e) => {
      if (e.target === rdCalClear || e.target.closest(".cal-clear")) {
        e.stopPropagation();
        rdCalClearSelection();
        return;
      }
      rdCalPopup.classList.toggle("open");
      if (rdCalPopup.classList.contains("open")) rdCalRender();
    });
    if (rdCalPrev)
      rdCalPrev.addEventListener("click", () => {
        rdCalViewDate.setMonth(rdCalViewDate.getMonth() - 1);
        rdCalRender();
      });
    if (rdCalNext)
      rdCalNext.addEventListener("click", () => {
        rdCalViewDate.setMonth(rdCalViewDate.getMonth() + 1);
        rdCalRender();
      });
    if (rdCalToday)
      rdCalToday.addEventListener("click", () => {
        rdCalViewDate = new Date();
        const n = new Date();
        rdCalSelect(
          n.getFullYear() +
            "-" +
            String(n.getMonth() + 1).padStart(2, "0") +
            "-" +
            String(n.getDate()).padStart(2, "0"),
        );
      });
    if (rdCalDays)
      rdCalDays.addEventListener("click", (e) => {
        const btn = e.target.closest(".cal-day");
        if (!btn || btn.classList.contains("outside") || !btn.dataset.date)
          return;
        rdCalSelect(btn.dataset.date);
      });
    document.addEventListener("click", (e) => {
      if (
        !e.target.closest("#rdCalWrapper") &&
        !e.target.closest("#mrCalTrigger") &&
        !e.target.closest("#rdCalPopup")
      ) {
        if (rdCalPopup) rdCalPopup.classList.remove("open");
      }
    });
    rdCalRender();
  }

  /* ─── Mobile road "Today" button — shares rdCalPopup and rdSelectedDate ─── */
  const mrCalTrigger = $("mrCalTrigger");
  const mrCalLabel = $("mrCalLabel");
  if (mrCalTrigger && rdCalPopup) {
    // rdCalPopup lives inside .home-desktop-only which is display:none on mobile,
    // so it can never open/show. Move it to document.body the first time the mobile
    // trigger is clicked so it's always in a visible stacking context.
    let _mrCalMoved = false;
    function ensureMrCalOnBody() {
      if (_mrCalMoved) return;
      _mrCalMoved = true;
      // Detach from desktop wrapper and attach to body
      document.body.appendChild(rdCalPopup);
      // Override .cal-popup default position:absolute (it was relative to wrapper)
      rdCalPopup.style.position = "fixed";
      rdCalPopup.style.zIndex = "9999";
    }

    mrCalTrigger.addEventListener("click", (e) => {
      e.stopPropagation();
      ensureMrCalOnBody();
      // Position popup below the trigger, clamped to viewport
      const rect = mrCalTrigger.getBoundingClientRect();
      const popW = 260; // matches .cal-popup width
      let left = rect.right - popW;
      if (left < 8) left = 8;
      rdCalPopup.style.top = rect.bottom + 8 + "px";
      rdCalPopup.style.left = left + "px";
      rdCalPopup.style.right = "auto";
      rdCalPopup.classList.toggle("open");
      if (rdCalPopup.classList.contains("open")) rdCalRender();
    });
    // Keep mobile label in sync with desktop label
    const origRdCalSelect = rdCalSelect;
    function syncMrLabel() {
      if (mrCalLabel && rdCalLabel)
        mrCalLabel.textContent = rdCalLabel.textContent;
    }
    // Patch rdCalSelect to also update mrCalLabel and re-render mobile road
    rdCalSelect = async function (dateStr) {
      origRdCalSelect(dateStr);
      syncMrLabel();
      await renderMobileRoad(allWoItems);
    };
    rdCalClearSelection = (function (orig) {
      return async function () {
        orig();
        if (mrCalLabel) mrCalLabel.textContent = "Today";
        await renderMobileRoad(allWoItems);
      };
    })(rdCalClearSelection);
  }

  /* ─── Init ─── */
  if (btnRefreshWorklist) {
    btnRefreshWorklist.addEventListener("click", () =>
      loadWorkOrders(selectedWoId),
    );
  }

  async function initApp() {
    await loadWorkOrders();
    autoResizeClosureNote();
    switchView("home");
  }

  document.addEventListener("DOMContentLoaded", async () => {
    bindLoginForm();
    const authed = await checkAuth();
    if (authed) {
      showMainView();
      await initApp();
    }
  });
})();
