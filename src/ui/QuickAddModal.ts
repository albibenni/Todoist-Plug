import { App, Menu, Modal, Notice, setIcon } from "obsidian";

import type { AddTaskArgs, Label, Project } from "../api";
import type { TodoistService } from "../services/TodoistService";
import type { TodoistPluginSettings } from "../types";
import {
  formatDateShorthandLabel,
  formatLocalDate,
  parseDateShorthand,
  type ParsedDateShorthand,
} from "./DateShorthand";
import { MatchingTasksModal } from "./MatchingTasksModal";

interface ActiveDateShorthand extends ParsedDateShorthand {
  ownsDate: boolean;
  previousDueDate: string;
}

export class QuickAddModal extends Modal {
  private taskTitle = "";
  private taskDesc = "";
  private dueDate = "";
  private priority = 1;
  private projectId = "";
  private labels: string[] = [];
  private dueTime = "";
  private isSubmitting = false;
  private submitButton: HTMLButtonElement | null = null;
  private popoverCleanups = new Set<() => void>();
  private dateShorthand: ActiveDateShorthand | null = null;

  private service: TodoistService;
  private initialUrl: string;

  constructor(
    app: App,
    service: TodoistService,
    settings: TodoistPluginSettings,
    initialTitle: string = "",
    initialUrl: string = "",
  ) {
    super(app);
    this.service = service;

    this.initialUrl = initialUrl;

    this.taskTitle = initialTitle;
    this.dueDate =
      settings.defaultDate === "no date" ? "" : settings.defaultDate || "today";
    this.priority = settings.defaultPriority || 1;
    this.projectId = settings.defaultProject || "";
    this.labels = [...(settings.defaultLabels || [])];
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();

    const root = contentEl.createDiv("task-creation-modal-root");

    const TODOIST_COLORS: Record<string, string> = {
      berry_red: "#b8256f",
      red: "#db4035",
      orange: "#ff9933",
      yellow: "#fad000",
      olive_green: "#afb83b",
      lime_green: "#7ecc49",
      green: "#299438",
      mint_green: "#6accbc",
      teal: "#158fad",
      sky_blue: "#14aaf5",
      light_blue: "#96c3eb",
      blue: "#4073ff",
      grape: "#884dff",
      violet: "#af38eb",
      lavender: "#eb96eb",
      magenta: "#e05194",
      salmon: "#ff8d85",
      charcoal: "#808080",
      grey: "#b8b8b8",
      taupe: "#ccac93",
    };

    let labelsCache: Label[] = [];
    void this.service
      .getLabels()
      .then((labels) => {
        labelsCache = labels;
      })
      .catch(() => new Notice("Failed to load Todoist labels."));

    // Title
    const nameGroup = root.createDiv("task-content-input task-name");
    const titleInput = nameGroup.createEl("textarea");
    titleInput.placeholder = "Task name";
    titleInput.value = this.taskTitle;
    titleInput.rows = 1;
    const shorthandChip = nameGroup.createDiv("date-shorthand-chip");
    shorthandChip.setAttribute("aria-live", "polite");
    this.updateDateShorthand(shorthandChip);
    titleInput.addEventListener("input", (e) => {
      this.taskTitle = (e.target as HTMLTextAreaElement).value;
      this.updateDateShorthand(shorthandChip, dateLabelSpan);
      this.autoResizeTextarea(titleInput);
    });

    // Description
    const descGroup = root.createDiv("task-content-input task-description");
    const descInput = descGroup.createEl("textarea");
    descInput.placeholder = "Description";
    descInput.value = this.taskDesc;
    descInput.rows = 1;
    descInput.addEventListener("input", (e) => {
      this.taskDesc = (e.target as HTMLTextAreaElement).value;
      this.autoResizeTextarea(descInput);
    });

    // Selectors
    const selectors = root.createDiv("task-creation-selectors");
    const groupLeft = selectors.createDiv("task-creation-selectors-group");

    const dateContainer = groupLeft.createDiv();
    dateContainer.setCssStyles({ position: "relative" });

    const dateBtn = dateContainer.createEl("button");
    const dateBtnIcon = dateBtn.createSpan("obsidian-icon");
    setIcon(dateBtnIcon, "calendar");
    const dateLabel = this.dueDate
      ? this.dueDate.charAt(0).toUpperCase() + this.dueDate.slice(1)
      : "No date";
    const dateLabelSpan = dateBtn.createSpan("date-label");
    dateLabelSpan.textContent = dateLabel;

    dateBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.showDatePopover(dateBtn);
    });

    const priorities = [
      { val: 1, text: "Priority 4" },
      { val: 2, text: "Priority 3" },
      { val: 3, text: "Priority 2" },
      { val: 4, text: "Priority 1" },
    ];

    const priorityBtn = groupLeft.createEl("button");
    const priorityIcon = priorityBtn.createSpan("obsidian-icon");
    setIcon(priorityIcon, "flag");
    const priorityLabel = priorityBtn.createSpan();
    const currentPri =
      priorities.find((p) => p.val === this.priority)?.text || "Priority 4";
    priorityLabel.textContent = currentPri;

    priorityBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const menu = new Menu();
      priorities.forEach((p) => {
        menu.addItem((item) => {
          item
            .setTitle(p.text)
            .setIcon("flag")
            .onClick(() => {
              this.priority = p.val;
              priorityLabel.textContent = p.text;
            });
        });
      });
      const rect = priorityBtn.getBoundingClientRect();
      menu.showAtPosition({ x: rect.left, y: rect.bottom });
    });

    const labelBtn = groupLeft.createEl("button");
    const labelIcon = labelBtn.createSpan("obsidian-icon");
    setIcon(labelIcon, "tag");
    const labelLabel = labelBtn.createSpan();
    labelLabel.textContent =
      this.labels.length > 0 ? `Labels (${this.labels.length})` : "Labels (0)";

    labelBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.showLabelPopover(labelBtn, labelLabel, labelsCache, TODOIST_COLORS);
    });

    // Link notes
    if (this.initialUrl) {
      const notes = root.createDiv("task-creation-notes");
      const ul = notes.createEl("ul");
      const li = ul.createEl("li");
      li.textContent =
        "A link to this page will be appended to the task description";
    }

    root.createEl("hr");

    const controls = root.createDiv("task-creation-controls");

    const projectDiv = controls.createDiv();
    const projectBtn = projectDiv.createEl("button");
    projectBtn.addClass("project-selector");
    projectBtn.setAttribute("aria-label", "Set project");

    const projectIcon = projectBtn.createSpan(
      "obsidian-icon todoist-project-icon",
    );
    setIcon(projectIcon, this.projectId ? "hash" : "inbox");

    const projectLabel = projectBtn.createSpan();
    projectLabel.textContent = "Inbox";

    const chevronIcon = projectBtn.createSpan("obsidian-icon");
    setIcon(chevronIcon, "chevron-down");

    let projectsCache: Project[] = [];
    void this.service
      .getProjects()
      .then((projects) => {
        projectsCache = projects.filter(
          (p) => p.name !== "Inbox" && !p.inbox_project,
        );
        const proj = projects.find((p) => p.id === this.projectId);
        if (proj) {
          projectLabel.textContent = proj.name;
          if (proj.color && TODOIST_COLORS[proj.color]) {
            projectIcon.setCssStyles({ color: TODOIST_COLORS[proj.color]! });
          }
        }
      })
      .catch(() => new Notice("Failed to load Todoist projects."));

    projectBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.showProjectPopover(
        projectBtn,
        projectLabel,
        projectIcon,
        projectsCache,
        TODOIST_COLORS,
      );
    });

    const actionGrp = controls.createDiv("task-creation-action");

    const checkBtn = actionGrp.createEl("button");
    checkBtn.textContent = "Check if exists";
    checkBtn.setCssStyles({ marginRight: "auto" }); // Push it to the left side if possible, or just space it
    checkBtn.addEventListener("click", () => {
      void (async () => {
        const parsedShorthand = parseDateShorthand(this.taskTitle);
        const taskContent =
          parsedShorthand?.cleanTitle ?? this.taskTitle.trim();
        if (!taskContent) {
          new Notice("Task title is empty");
          return;
        }

        let filenameForCheck: string | undefined = undefined;
        if (this.initialUrl) {
          const fileMatch = this.initialUrl.match(/file=([^&]+)/);
          if (fileMatch && fileMatch[1]) {
            filenameForCheck = decodeURIComponent(fileMatch[1]);
            filenameForCheck = filenameForCheck
              .replace(/\.md$/, "")
              .split("/")
              .pop();
          }
        }

        new Notice(`Searching Todoist for: "${taskContent}"...`);
        checkBtn.disabled = true;
        checkBtn.textContent = "Checking...";

        try {
          const matchingTasks = await this.service.findMatchingTasks(
            taskContent,
            filenameForCheck,
          );
          if (matchingTasks.length > 0) {
            new MatchingTasksModal(
              this.app,
              this.service,
              matchingTasks,
            ).open();
          } else {
            new Notice("❌ No matching task found in Todoist.");
          }
        } catch {
          new Notice("Failed to check Todoist.");
        } finally {
          checkBtn.disabled = false;
          checkBtn.textContent = "Check if exists";
        }
      })();
    });

    const cancelBtn = actionGrp.createEl("button");
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => this.close());

    const addBtn = actionGrp.createEl("button");
    addBtn.addClass("mod-cta");
    addBtn.textContent = "Add task";
    this.submitButton = addBtn;
    addBtn.addEventListener("click", () => void this.submitTask());

    // Focus and resize initially
    window.setTimeout(() => {
      if (!this.isMobileDocument(titleInput.ownerDocument)) {
        titleInput.focus();
      }
      this.autoResizeTextarea(titleInput);
      this.autoResizeTextarea(descInput);
    }, 100);

    // Handle Enter to submit (only if focus is not on description textarea)
    titleInput.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void this.submitTask();
      }
    });
  }

  private autoResizeTextarea(textarea: HTMLTextAreaElement) {
    textarea.setCssStyles({ height: "auto" });
    textarea.setCssStyles({ height: textarea.scrollHeight + "px" });
  }

  private updateDateShorthand(chip: HTMLElement, dateLabel?: HTMLElement) {
    const parsed = parseDateShorthand(this.taskTitle);
    if (!parsed) {
      if (this.dateShorthand?.ownsDate) {
        this.dueDate = this.dateShorthand.previousDueDate;
      }
      this.dateShorthand = null;
      chip.textContent = "";
      chip.hidden = true;
      this.updateDateLabel(dateLabel);
      return;
    }

    const shorthandChanged = parsed.token !== this.dateShorthand?.token;
    if (!this.dateShorthand) {
      this.dateShorthand = {
        ...parsed,
        ownsDate: true,
        previousDueDate: this.dueDate,
      };
      this.dueDate = parsed.dueDate;
    } else if (shorthandChanged) {
      const previousDueDate = this.dateShorthand.ownsDate
        ? this.dateShorthand.previousDueDate
        : this.dueDate;
      this.dateShorthand = {
        ...parsed,
        ownsDate: true,
        previousDueDate,
      };
      this.dueDate = parsed.dueDate;
    } else {
      this.dateShorthand = { ...this.dateShorthand, ...parsed };
    }

    chip.hidden = false;
    chip.textContent = formatDateShorthandLabel(parsed);
    chip.classList.toggle("is-overridden", !this.dateShorthand.ownsDate);
    this.updateDateLabel(dateLabel);
  }

  private updateDateLabel(dateLabel?: HTMLElement) {
    if (!dateLabel) return;
    dateLabel.textContent = this.dueDate
      ? this.dueDate.charAt(0).toUpperCase() + this.dueDate.slice(1)
      : "No date";
  }

  private applyManualDueDate(
    dueDate: string,
    displayText: string,
    dateLabel: HTMLElement,
  ) {
    this.dueDate = dueDate;
    dateLabel.textContent = displayText;
    if (this.dateShorthand) {
      this.dateShorthand.ownsDate = false;
      this.contentEl
        .querySelector(".date-shorthand-chip")
        ?.classList.add("is-overridden");
    }
  }

  private selectedCalendarDate(today: Date): string | null {
    if (/^\d{4}-\d{2}-\d{2}$/.test(this.dueDate)) return this.dueDate;

    const selected = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
    );
    if (this.dueDate === "tomorrow") selected.setDate(selected.getDate() + 1);
    else if (this.dueDate === "next week")
      selected.setDate(selected.getDate() + 7);
    else if (this.dueDate !== "today") return null;

    return formatLocalDate(selected);
  }

  private isMobileDocument(ownerDocument: Document) {
    return (
      ownerDocument.body.classList.contains("is-mobile") ||
      ownerDocument.documentElement.classList.contains("is-mobile")
    );
  }

  private showProjectPopover(
    btn: HTMLButtonElement,
    label: HTMLSpanElement,
    iconElem: HTMLSpanElement,
    projects: Project[],
    colors: Record<string, string>,
  ) {
    if (this.popoverCleanups.size > 0) {
      this.closePopovers();
      return;
    }

    const popover = btn.ownerDocument.body.createDiv(
      "task-option-dialog task-project-menu",
    );
    const rect = btn.getBoundingClientRect();
    popover.setCssStyles({ position: "fixed" });
    popover.setCssStyles({ top: `${rect.bottom + 4}px` });
    popover.setCssStyles({ left: `${rect.left}px` });
    popover.setCssStyles({ zIndex: "1000" });

    const searchContainer = popover.createDiv("search-filter-container");
    const searchInput = searchContainer.createEl("input", { type: "text" });
    searchInput.placeholder = "Type a project name";

    popover.createEl("hr");

    const listContainer = popover.createDiv("project-options-list");

    const renderProjects = (filter: string) => {
      listContainer.empty();

      if ("inbox".includes(filter.toLowerCase())) {
        const inboxItem = listContainer.createDiv("project-option");
        const inboxIconSpan = inboxItem.createSpan("obsidian-icon");
        setIcon(inboxIconSpan, "inbox");
        inboxItem.createSpan().textContent = "Inbox";
        inboxItem.addEventListener("click", () => {
          this.projectId = "";
          label.textContent = "Inbox";
          setIcon(iconElem, "inbox");
          iconElem.setCssStyles({ color: "" });
          popover.remove();
        });
      }

      projects.forEach((p) => {
        if (!p.name.toLowerCase().includes(filter.toLowerCase())) return;

        const item = listContainer.createDiv("project-option");
        const iconSpan = item.createSpan("obsidian-icon");
        setIcon(iconSpan, "hash");
        if (p.color && colors[p.color]) {
          iconSpan.setCssStyles({ color: colors[p.color]! });
        }
        item.createSpan().textContent = p.name;

        item.addEventListener("click", () => {
          this.projectId = p.id;
          label.textContent = p.name;
          setIcon(iconElem, "hash");
          if (p.color && colors[p.color]) {
            iconElem.setCssStyles({ color: colors[p.color]! });
          } else {
            iconElem.setCssStyles({ color: "" });
          }
          popover.remove();
        });
      });
    };

    renderProjects("");

    searchInput.addEventListener("input", (e) => {
      renderProjects((e.target as HTMLInputElement).value);
    });

    this.registerPopover(popover, btn.ownerDocument, searchInput);
  }

  private showLabelPopover(
    btn: HTMLButtonElement,
    labelText: HTMLSpanElement,
    labels: Label[],
    colors: Record<string, string>,
  ) {
    if (this.popoverCleanups.size > 0) {
      this.closePopovers();
      return;
    }

    const popover = btn.ownerDocument.body.createDiv(
      "task-option-dialog task-label-menu task-project-menu",
    );
    const rect = btn.getBoundingClientRect();
    popover.setCssStyles({ position: "fixed" });
    popover.setCssStyles({ top: `${rect.bottom + 4}px` });
    popover.setCssStyles({ left: `${rect.left}px` });
    popover.setCssStyles({ zIndex: "1000" });

    const searchContainer = popover.createDiv("search-filter-container");
    const searchInput = searchContainer.createEl("input", { type: "text" });
    searchInput.placeholder = "Type a label name";

    popover.createEl("hr");

    const listContainer = popover.createDiv("project-options-list");

    const renderLabels = (filter: string) => {
      listContainer.empty();

      labels.forEach((l) => {
        if (!l.name.toLowerCase().includes(filter.toLowerCase())) return;

        const item = listContainer.createDiv("project-option");

        const iconSpan = item.createSpan("obsidian-icon");
        setIcon(iconSpan, "tag");
        if (l.color && colors[l.color]) {
          iconSpan.setCssStyles({ color: colors[l.color]! });
        }

        const labelName = item.createSpan();
        labelName.textContent = l.name;

        if (this.labels.includes(l.name)) {
          item.setCssStyles({
            backgroundColor: "var(--background-modifier-active-hover)",
          });
        }

        item.addEventListener("click", (e) => {
          e.stopPropagation();
          if (this.labels.includes(l.name)) {
            this.labels = this.labels.filter((name) => name !== l.name);
          } else {
            this.labels.push(l.name);
          }
          labelText.textContent =
            this.labels.length > 0
              ? `Labels (${this.labels.length})`
              : "Labels (0)";
          renderLabels(searchInput.value);
        });
      });
    };

    renderLabels("");

    searchInput.addEventListener("input", (e) => {
      renderLabels((e.target as HTMLInputElement).value);
    });

    this.registerPopover(popover, btn.ownerDocument, searchInput);
  }

  private showDatePopover(btn: HTMLButtonElement) {
    if (this.popoverCleanups.size > 0) {
      this.closePopovers();
      return;
    }

    const popover = btn.ownerDocument.body.createDiv(
      "task-option-dialog task-date-menu",
    );
    const rect = btn.getBoundingClientRect();
    popover.setCssStyles({ position: "fixed" });
    popover.setCssStyles({ top: `${rect.bottom + 4}px` });
    popover.setCssStyles({ left: `${rect.left}px` });
    popover.setCssStyles({ zIndex: "1000" });

    const addSuggestion = (
      iconId: string,
      text: string,
      dayText: string,
      val: string,
    ) => {
      const item = popover.createDiv("date-suggestion-elem");
      const label = item.createDiv("date-suggestion-label");
      const iconSpan = label.createSpan("obsidian-icon");
      setIcon(iconSpan, iconId);
      label.createSpan().textContent = text;
      item.createDiv("date-suggestion-day").textContent = dayText;
      item.addEventListener("click", () => {
        this.applyManualDueDate(val, text, btn.querySelector(".date-label")!);
        popover.remove();
      });
    };

    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const nextWeek = new Date(today);
    nextWeek.setDate(nextWeek.getDate() + 7);
    const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

    addSuggestion("calendar", "Today", dayNames[today.getDay()]!, "today");
    addSuggestion("sun", "Tomorrow", dayNames[tomorrow.getDay()]!, "tomorrow");
    addSuggestion(
      "calendar-clock",
      "Next week",
      dayNames[nextWeek.getDay()]!,
      "next week",
    );
    addSuggestion("ban", "No date", "", "");

    popover.createEl("hr");

    const datePicker = popover.createDiv("date-picker");
    const header = datePicker.createEl("header");
    const monthLabel = header.createEl("h4");
    const monthNames = [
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
    const currentDisplayMonth = new Date();

    const controls = header.createDiv("date-picker-controls");
    const prevBtn = controls.createEl("button");
    prevBtn.textContent = "◀";
    const nextBtn = controls.createEl("button");
    nextBtn.textContent = "▶";

    const grid = datePicker.createDiv("calendar-grid");

    const renderCalendar = (monthDate: Date) => {
      grid.empty();
      monthLabel.textContent = `${monthNames[monthDate.getMonth()]} ${monthDate.getFullYear()}`;
      const todayDate = formatLocalDate(today);
      const selectedDate = this.selectedCalendarDate(today);

      ["S", "M", "T", "W", "T", "F", "S"].forEach((d) => {
        const dayHeader = grid.createDiv("calendar-day-header");
        dayHeader.textContent = d;
      });

      const firstDay = new Date(
        monthDate.getFullYear(),
        monthDate.getMonth(),
        1,
      );
      const lastDay = new Date(
        monthDate.getFullYear(),
        monthDate.getMonth() + 1,
        0,
      );
      const startPad = firstDay.getDay();
      const totalDays = lastDay.getDate();

      for (let i = 0; i < startPad; i++) {
        const cell = grid.createDiv("calendar-cell");
        cell.setAttribute("data-outside-month", "true");
      }

      for (let i = 1; i <= totalDays; i++) {
        const cell = grid.createDiv("calendar-cell");
        cell.textContent = i.toString();
        const cellDate = formatLocalDate(
          new Date(monthDate.getFullYear(), monthDate.getMonth(), i),
        );
        if (cellDate === todayDate) {
          cell.setAttribute("data-today", "true");
          cell.setAttribute("aria-label", "Today");
        }
        if (cellDate === selectedDate) {
          cell.setAttribute("data-selected", "true");
        }

        cell.addEventListener("click", () => {
          const selDate = new Date(
            monthDate.getFullYear(),
            monthDate.getMonth(),
            i,
          );
          const dueDate = `${selDate.getFullYear()}-${String(selDate.getMonth() + 1).padStart(2, "0")}-${String(selDate.getDate()).padStart(2, "0")}`;
          this.applyManualDueDate(
            dueDate,
            dueDate,
            btn.querySelector(".date-label")!,
          );
          popover.remove();
        });
      }
    };

    renderCalendar(currentDisplayMonth);

    prevBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      currentDisplayMonth.setMonth(currentDisplayMonth.getMonth() - 1);
      renderCalendar(currentDisplayMonth);
    });

    nextBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      currentDisplayMonth.setMonth(currentDisplayMonth.getMonth() + 1);
      renderCalendar(currentDisplayMonth);
    });

    popover.createEl("hr");
    const timeContainer = popover.createDiv("time-picker-container");
    const timeIconSpan = timeContainer.createSpan("obsidian-icon");
    setIcon(timeIconSpan, "clock");
    const timeInput = timeContainer.createEl("input", { type: "time" });
    timeInput.value = this.dueTime;
    timeInput.addEventListener("change", () => {
      if (!this.dueDate) {
        timeInput.value = "";
        new Notice("Select a date before adding a time.");
        return;
      }
      this.dueTime = timeInput.value;
    });

    this.registerPopover(popover, btn.ownerDocument);
  }

  private registerPopover(
    popover: HTMLElement,
    ownerDocument: Document,
    focusElement?: HTMLElement,
  ) {
    const closePopover = (event: MouseEvent) => {
      if (!popover.contains(event.target as Node)) cleanup();
    };
    const cleanup = () => {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      popover.remove();
      ownerDocument.removeEventListener("click", closePopover);
      this.popoverCleanups.delete(cleanup);
    };
    this.popoverCleanups.add(cleanup);
    const timeoutId = window.setTimeout(() => {
      ownerDocument.addEventListener("click", closePopover);
      if (!this.isMobileDocument(ownerDocument)) {
        focusElement?.focus();
      }
    }, 0);
  }

  private closePopovers() {
    for (const cleanup of this.popoverCleanups) cleanup();
  }

  private async submitTask() {
    const parsedShorthand = parseDateShorthand(this.taskTitle);
    const taskContent = parsedShorthand?.cleanTitle ?? this.taskTitle.trim();
    if (!taskContent) {
      new Notice("Task title cannot be empty");
      return;
    }
    if (this.isSubmitting) return;
    this.isSubmitting = true;
    if (this.submitButton) {
      this.submitButton.disabled = true;
      this.submitButton.textContent = "Adding task...";
    }

    let finalDesc = this.taskDesc;
    if (this.initialUrl) {
      const linkMd = `\n\n[Open in Obsidian](${this.initialUrl})`;
      finalDesc += linkMd;
    }

    const args: AddTaskArgs = {
      content: taskContent,
      description: finalDesc,
      priority: this.priority,
      due_string: this.dueDate
        ? this.dueTime
          ? `${this.dueDate} at ${this.dueTime}`
          : this.dueDate
        : undefined,
    };

    if (this.projectId) {
      args.project_id = this.projectId;
    }

    if (this.labels && this.labels.length > 0) {
      args.labels = this.labels;
    }

    try {
      new Notice("Adding task...");
      await this.service.addTask(args);
      new Notice(`Successfully added: "${taskContent}"`);
      this.close();
    } catch {
      new Notice("Failed to add task. Check your connection and token.");
    } finally {
      this.isSubmitting = false;
      if (this.submitButton) {
        this.submitButton.disabled = false;
        this.submitButton.textContent = "Add task";
      }
    }
  }

  onClose() {
    this.closePopovers();
    this.submitButton = null;
    const { contentEl } = this;
    contentEl.empty();
  }
}
