const { formatInTimeZone } = require('date-fns-tz');
const { parseISO } = require('date-fns');

/**
 * สรุปนัดหมายและงานค้าง
 */
function createSummaryFlex(notionTasks, calendarEvents, title = "รายการสำหรับวันนี้ค่ะ", note = null) {
  const contents = [];

  // Header
  contents.push({
    "type": "box",
    "layout": "vertical",
    "contents": [
      {
        "type": "text",
        "text": title,
        "weight": "bold",
        "size": "xl",
        "color": "#111111"
      }
    ]
  });

  // Note Section (AI Suggestions)
  if (note) {
    contents.push({
      "type": "box",
      "layout": "vertical",
      "margin": "lg",
      "paddingAll": "md",
      "backgroundColor": "#F0F7FF",
      "cornerRadius": "md",
      "contents": [
        {
          "type": "text",
          "text": "💡 เลขาแนะนำว่า:",
          "weight": "bold",
          "size": "xs",
          "color": "#4285F4"
        },
        {
          "type": "text",
          "text": note,
          "size": "xs",
          "color": "#444444",
          "margin": "xs",
          "wrap": true
        }
      ]
    });
  }

  // Calendar Section
  if (calendarEvents && calendarEvents.length > 0) {
    contents.push({
      "type": "text",
      "text": "📅 นัดหมายในปฏิทิน",
      "weight": "bold",
      "size": "md",
      "margin": "lg",
      "color": "#444444"
    });
    
    calendarEvents.forEach(event => {
      const start = event.start.dateTime || event.start.date;
      const end = event.end.dateTime || event.end.date;
      const isAllDay = !event.start.dateTime;
      const timeStr = isAllDay ? 'ทั้งวัน' : formatInTimeZone(parseISO(start), 'Asia/Bangkok', 'HH:mm');
      const endTimeStr = isAllDay ? '' : ` - ${formatInTimeZone(parseISO(end), 'Asia/Bangkok', 'HH:mm')}`;
      
      const eventButtons = [];
      if (event.location) {
        eventButtons.push({
          "type": "button",
          "action": {
            "type": "uri",
            "label": "📍 แผนที่",
            "uri": `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(event.location)}`
          },
          "style": "link",
          "height": "sm",
          "flex": 1
        });
      }
      
      // For display, we can show more
      const displaySummary = event.summary.length > 30 ? event.summary.substring(0, 30) + '...' : event.summary;

      // Reschedule Button
      eventButtons.push({
        "type": "button",
        "action": {
          "type": "postback",
          "data": `action=reschedule_event&id=${event.id}`,
          "label": "⏰ เลื่อนนัด",
          "displayText": `อยากเลื่อนนัดเรื่อง "${displaySummary}" ค่ะ`
        },
        "style": "link",
        "height": "sm",
        "flex": 1
      });

      // Delete Button
      eventButtons.push({
        "type": "button",
        "action": {
          "type": "postback",
          "data": `action=confirm_delete_event&id=${event.id}`,
          "label": "🗑️ ยกเลิก",
          "displayText": `ขอยกเลิกนัดเรื่อง "${displaySummary}" ค่ะ`
        },
        "style": "link",
        "height": "sm",
        "color": "#FF4B4B",
        "flex": 1
      });

      contents.push({
        "type": "box",
        "layout": "vertical",
        "margin": "md",
        "paddingAll": "md",
        "backgroundColor": "#FFFFFF",
        "borderColor": "#E5E7EB",
        "borderWidth": "1px",
        "cornerRadius": "md",
        "contents": [
          {
            "type": "box",
            "layout": "horizontal",
            "contents": [
              {
                "type": "box",
                "layout": "vertical",
                "width": "4px",
                "backgroundColor": "#4285F4",
                "cornerRadius": "sm",
                "contents": []
              },
              {
                "type": "box",
                "layout": "vertical",
                "margin": "md",
                "contents": [
                  {
                    "type": "text",
                    "text": event.summary,
                    "weight": "bold",
                    "size": "sm",
                    "color": "#111827",
                    "wrap": true
                  },
                  {
                    "type": "text",
                    "text": `${timeStr}${endTimeStr}`,
                    "size": "xs",
                    "color": "#6B7280",
                    "margin": "xs"
                  }
                ]
              }
            ]
          },
          {
            "type": "box",
            "layout": "horizontal",
            "margin": "sm",
            "contents": eventButtons
          }
        ]
      });
    });
  }

  // Notion Section
  if (notionTasks && notionTasks.length > 0) {
    contents.push({
      "type": "text",
      "text": "📝 งานค้างใน Notion",
      "weight": "bold",
      "size": "md",
      "margin": "xl",
      "color": "#444444"
    });

    notionTasks.forEach(task => {
      const priorityColor = task.priority === 'High' ? '#FF4B4B' : (task.priority === 'Medium' ? '#FFB23F' : '#4CAF50');
      
      contents.push({
        "type": "box",
        "layout": "vertical",
        "margin": "md",
        "paddingAll": "md",
        "backgroundColor": "#F8F9FA",
        "cornerRadius": "md",
        "contents": [
          {
            "type": "box",
            "layout": "horizontal",
            "contents": [
              {
                "type": "text",
                "text": "●",
                "color": priorityColor,
                "size": "xs",
                "flex": 1
              },
              {
                "type": "text",
                "text": task.title,
                "size": "sm",
                "weight": "bold",
                "flex": 9,
                "wrap": true
              }
            ]
          },
          {
            "type": "box",
            "layout": "horizontal",
            "margin": "sm",
            "contents": [
              {
                "type": "button",
                "action": {
                  "type": "postback",
                  "data": `action=done_task&id=${task.id}`,
                  "label": "✅ เสร็จแล้ว",
                  "displayText": `ทำเรื่อง "${task.title}" เสร็จแล้วค่ะ`
                },
                "style": "secondary",
                "height": "sm",
                "flex": 1
              },
              {
                "type": "button",
                "action": {
                  "type": "uri",
                  "label": "🔗 ดูงาน",
                  "uri": task.url
                },
                "style": "link",
                "height": "sm",
                "flex": 1
              }
            ]
          }
        ]
      });
    });
  }

  return {
    "type": "flex",
    "altText": title,
    "contents": {
      "type": "bubble",
      "body": {
        "type": "box",
        "layout": "vertical",
        "contents": contents
      }
    }
  };
}

/**
 * การ์ดแจ้งเตือน (Reminder) สำหรับ Calendar หรือ Notion
 */
function createReminderFlex(title, time, type = 'calendar', extra = {}) {
  const isCalendar = type === 'calendar';
  const icon = isCalendar ? '📅' : '📝';
  const color = isCalendar ? '#4285F4' : '#FFB23F';

  const footerContents = [];
  if (extra.location) {
    footerContents.push({
      "type": "button",
      "action": {
        "type": "uri",
        "label": "📍 แผนที่",
        "uri": `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(extra.location)}`
      },
      "style": "primary",
      "color": "#4285F4",
      "height": "sm",
      "margin": "sm"
    });
  }
  if (extra.url) {
    footerContents.push({
      "type": "button",
      "action": {
        "type": "uri",
        "label": isCalendar ? "🔗 ดูนัดหมาย" : "🔗 ดูรายละเอียดงาน",
        "uri": extra.url
      },
      "style": "secondary",
      "height": "sm",
      "margin": "sm"
    });
  }
  if (!isCalendar && extra.taskId) {
    footerContents.unshift({
      "type": "button",
      "action": {
        "type": "postback",
        "label": "✅ เสร็จแล้ว",
        "data": `action=done_task&id=${extra.taskId}`,
        "displayText": `ทำเรื่อง "${title}" เสร็จแล้วค่ะ`
      },
      "style": extra.due ? "primary" : "secondary",
      ...(extra.due ? { "color": "#4CAF50" } : {}),
      "height": "sm",
      "margin": "sm"
    });
  }

  return {
    "type": "flex",
    "altText": `🔔 แจ้งเตือน: ${title}`,
    "contents": {
      "type": "bubble",
      "body": {
        "type": "box",
        "layout": "vertical",
        "contents": [
          {
            "type": "text",
            "text": extra.due ? "🔔 ถึงเวลาทำงานนี้แล้วค่ะ" : "🔔 แจ้งเตือนล่วงหน้าค่ะ",
            "weight": "bold",
            "size": "sm",
            "color": color
          },
          {
            "type": "text",
            "text": title,
            "weight": "bold",
            "size": "xl",
            "margin": "md",
            "wrap": true
          },
          {
            "type": "box",
            "layout": "horizontal",
            "margin": "md",
            "contents": [
              {
                "type": "text",
                "text": `${icon} เวลา:`,
                "size": "sm",
                "color": "#888888",
                "flex": 3
              },
              {
                "type": "text",
                "text": time,
                "size": "sm",
                "color": "#111111",
                "flex": 7,
                "weight": "bold"
              }
            ]
          }
        ]
      },
      ...(footerContents.length > 0 ? {
        "footer": {
          "type": "box",
          "layout": "vertical",
          "contents": footerContents
        }
      } : {})
    }
  };
}

/**
 * แผนการเดินทางที่อ้างอิงเวลาจาก route provider
 */
function createTravelPlanFlex(plan) {
  const leaveAt = parseISO(plan.leaveAt);
  const arrivalTime = parseISO(plan.arrivalTime);
  const checkedAt = parseISO(plan.checkedAt);
  const routeTimeBasis = parseISO(plan.routeTimeBasis);
  const shouldLeaveNow = leaveAt <= checkedAt;
  const distance = Number.isFinite(plan.distanceMeters)
    ? `${(plan.distanceMeters / 1000).toLocaleString('th-TH', { maximumFractionDigits: 1 })} กม.`
    : null;
  const modeLabels = {
    DRIVE: 'รถยนต์',
    TWO_WHEELER: 'มอเตอร์ไซค์',
    WALK: 'เดิน',
    BICYCLE: 'จักรยาน',
    TRANSIT: 'ขนส่งสาธารณะ'
  };
  const mapMode = {
    DRIVE: 'driving',
    WALK: 'walking',
    BICYCLE: 'bicycling',
    TRANSIT: 'transit'
  }[plan.travelMode] || 'driving';
  const mapUrl = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(plan.origin)}&destination=${encodeURIComponent(plan.destination)}&travelmode=${mapMode}`;

  const detailRows = [
    ['ถึง', formatInTimeZone(arrivalTime, 'Asia/Bangkok', 'd/M HH:mm น.')],
    ['ใช้เวลา', `${plan.durationMinutes} นาที${distance ? ` · ${distance}` : ''}`],
    ['เวลาเผื่อ', `${plan.bufferMinutes} นาที`],
    ['เดินทาง', modeLabels[plan.travelMode] || plan.travelMode]
  ];

  return {
    type: 'flex',
    altText: `แผนเดินทาง: ควรออก${shouldLeaveNow ? 'ตอนนี้' : ` ${formatInTimeZone(leaveAt, 'Asia/Bangkok', 'HH:mm น.')}`}`,
    contents: {
      type: 'bubble',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: shouldLeaveNow ? '#B91C1C' : '#0F766E',
        paddingAll: 'lg',
        contents: [
          { type: 'text', text: '🚗 แผนการเดินทาง', color: '#FFFFFF', weight: 'bold', size: 'lg' },
          {
            type: 'text',
            text: shouldLeaveNow
              ? 'ควรออกเดินทางตอนนี้ค่ะ'
              : `ควรออก ${formatInTimeZone(leaveAt, 'Asia/Bangkok', 'HH:mm น.')}`,
            color: '#FFFFFF',
            weight: 'bold',
            size: 'xl',
            margin: 'sm'
          }
        ]
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'md',
        contents: [
          { type: 'text', text: plan.destination, weight: 'bold', wrap: true, color: '#111827' },
          { type: 'text', text: `จาก ${plan.origin}`, size: 'sm', wrap: true, color: '#6B7280' },
          { type: 'separator' },
          ...detailRows.map(([label, value]) => ({
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: label, size: 'sm', color: '#6B7280', flex: 3 },
              { type: 'text', text: value, size: 'sm', color: '#111827', align: 'end', flex: 7, wrap: true }
            ]
          })),
          {
            type: 'text',
            text: `${plan.source} · ตรวจ ${formatInTimeZone(checkedAt, 'Asia/Bangkok', 'd/M HH:mm น.')} · ประเมินเส้นทางช่วง ${formatInTimeZone(routeTimeBasis, 'Asia/Bangkok', 'HH:mm น.')}`,
            size: 'xxs',
            color: '#9CA3AF',
            wrap: true
          }
        ]
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        contents: [{
          type: 'button',
          style: 'primary',
          color: '#0F766E',
          action: { type: 'uri', label: 'เปิดเส้นทาง', uri: mapUrl }
        }]
      }
    }
  };
}

/**
 * การ์ดแจ้งนัดซ้อน (Conflict)
 */
function createConflictFlex(newTitle, conflicts, confirmationId) {
  return {
    "type": "flex",
    "altText": "⚠️ ตรวจพบนัดซ้อนค่ะ",
    "contents": {
      "type": "bubble",
      "body": {
        "type": "box",
        "layout": "vertical",
        "contents": [
          {
            "type": "text",
            "text": "⚠️ ตรวจพบนัดซ้อนค่ะ",
            "weight": "bold",
            "size": "md",
            "color": "#FF4B4B"
          },
          {
            "type": "text",
            "text": `เรื่องที่กำลังจะลง: ${newTitle}`,
            "size": "sm",
            "margin": "sm",
            "color": "#444444",
            "wrap": true
          },
          {
            "type": "text",
            "text": "นัดที่มีอยู่แล้ว:",
            "weight": "bold",
            "size": "sm",
            "margin": "lg"
          },
          ...conflicts.map(c => ({
            "type": "text",
            "text": `• ${c.summary} (${formatInTimeZone(parseISO(c.start), 'Asia/Bangkok', 'HH:mm')} น.)`,
            "size": "sm",
            "margin": "xs",
            "color": "#111111"
          })),
          {
            "type": "text",
            "text": "เจ้านายยังต้องการให้เลขาลงนัดนี้อยู่ไหมคะ?",
            "size": "sm",
            "margin": "lg",
            "color": "#666666",
            "wrap": true
          }
        ]
      },
      "footer": {
        "type": "box",
        "layout": "horizontal",
        "spacing": "sm",
        "contents": [
          {
            "type": "button",
            "action": {
              "type": "postback",
              "label": "ลงนัดเลย",
              "data": `action=confirm_create_event&confirmationId=${confirmationId}`,
              "displayText": "ยืนยันลงนัดนี้แม้จะซ้อนกันค่ะ"
            },
            "style": "primary",
            "color": "#FF4B4B"
          },
          {
            "type": "button",
            "action": {
              "type": "message",
              "label": "หาเวลาอื่น",
              "text": "หาเวลาว่างอื่นให้หน่อย"
            },
            "style": "secondary"
          }
        ]
      }
    }
  };
}

/**
 * การ์ดแจ้งบันทึกสำเร็จ (Success Card)
 */
function createSuccessFlex(title, type = 'calendar', details = {}) {
  const isCalendar = type === 'calendar';
  return {
    "type": "flex",
    "altText": `✅ บันทึก${isCalendar ? 'นัดหมาย' : 'งาน'}เรียบร้อยค่ะ`,
    "contents": {
      "type": "bubble",
      "body": {
        "type": "box",
        "layout": "vertical",
        "contents": [
          {
            "type": "text",
            "text": "✅ บันทึกสำเร็จแล้วค่ะ",
            "weight": "bold",
            "size": "md",
            "color": "#4CAF50"
          },
          {
            "type": "text",
            "text": title,
            "weight": "bold",
            "size": "xl",
            "margin": "md",
            "wrap": true
          },
          {
            "type": "box",
            "layout": "vertical",
            "margin": "lg",
            "spacing": "sm",
            "contents": [
              {
                "type": "box",
                "layout": "horizontal",
                "contents": [
                  { "type": "text", "text": "ประเภท:", "size": "sm", "color": "#888888", "flex": 3 },
                  { "type": "text", "text": isCalendar ? "ปฏิทิน" : "Notion", "size": "sm", "color": "#111111", "flex": 7 }
                ]
              },
              ...(details.time ? [{
                "type": "box",
                "layout": "horizontal",
                "contents": [
                  { "type": "text", "text": "เวลา:", "size": "sm", "color": "#888888", "flex": 3 },
                  { "type": "text", "text": details.time, "size": "sm", "color": "#111111", "flex": 7 }
                ]
              }] : [])
            ]
          }
        ]
      },
      ...(details.url ? {
        "footer": {
          "type": "box",
          "layout": "vertical",
          "contents": [
            {
              "type": "button",
              "action": {
                "type": "uri",
                "label": "🔗 เปิดดูรายการ",
                "uri": details.url
              },
              "style": "link"
            }
          ]
        }
      } : {})
    }
  };
}

/**
 * การ์ดแสดงรายการนัดหมายหลายรายการ (แบบกลุ่มตามวันที่)
 */
function createCalendarListFlex(events, title = "รายการนัดหมายค่ะ") {
  const contents = [
    {
      "type": "text",
      "text": title,
      "weight": "bold",
      "size": "xl",
      "color": "#111111"
    }
  ];

  if (events.length === 0) {
    contents.push({
      "type": "text",
      "text": "ไม่มีนัดหมายในช่วงนี้ค่ะ",
      "margin": "md",
      "color": "#666666"
    });
  } else {
    // Group events by date
    const groups = {};
    events.forEach(e => {
      const dateStr = formatInTimeZone(parseISO(e.start), 'Asia/Bangkok', 'วันeeeeที่ d MMM');
      if (!groups[dateStr]) groups[dateStr] = [];
      groups[dateStr].push(e);
    });

    Object.keys(groups).forEach(date => {
      contents.push({
        "type": "text",
        "text": date,
        "weight": "bold",
        "size": "sm",
        "margin": "xl",
        "color": "#4285F4"
      });

      groups[date].forEach(e => {
        const timeStr = formatInTimeZone(parseISO(e.start), 'Asia/Bangkok', 'HH:mm');
        contents.push({
          "type": "box",
          "layout": "horizontal",
          "margin": "md",
          "contents": [
            { "type": "text", "text": timeStr, "size": "xs", "color": "#888888", "flex": 2 },
            { "type": "text", "text": e.summary, "size": "xs", "color": "#111111", "flex": 8, "wrap": true }
          ]
        });
      });
    });
  }

  return {
    "type": "flex",
    "altText": title,
    "contents": {
      "type": "bubble",
      "body": {
        "type": "box",
        "layout": "vertical",
        "contents": contents
      }
    }
  };
}

/**
 * การ์ดแสดงช่วงเวลาว่าง (Free Slots)
 */
function createFreeSlotsFlex(date, slots, eventId = null, summary = null) {
  const dateLabel = formatInTimeZone(parseISO(date), 'Asia/Bangkok', 'วันeeeeที่ d MMM');
  const contents = [
    {
      "type": "text",
      "text": eventId ? `เลือกเวลาใหม่สำหรับ: ${summary}` : "ช่วงเวลาที่ว่างค่ะ",
      "weight": "bold",
      "size": "lg",
      "wrap": true
    },
    {
      "type": "text",
      "text": dateLabel,
      "size": "sm",
      "color": "#888888",
      "margin": "xs"
    }
  ];

  if (slots.length === 0) {
    contents.push({
      "type": "text",
      "text": "ขออภัยค่ะ ไม่มีช่วงว่างที่แนะนำเลยค่ะ",
      "margin": "lg",
      "color": "#FF4B4B"
    });
  } else {
    slots.forEach(slot => {
      const buttonAction = eventId ? {
        "type": "postback",
        "label": "เลือกเวลานี้",
        "data": `action=execute_reschedule&id=${eventId}&date=${date}&start=${slot.start}&end=${slot.end}`,
        "displayText": `ตกลงเลื่อนเป็นเวลา ${slot.start} - ${slot.end} ค่ะ`
      } : {
        "type": "message",
        "label": "จองเวลานี้",
        "text": `จองนัดเวลา ${slot.start} น. ของ${dateLabel} เรื่อง...`
      };

      contents.push({
        "type": "box",
        "layout": "horizontal",
        "margin": "md",
        "contents": [
          {
            "type": "text",
            "text": `${slot.start} - ${slot.end}`,
            "size": "sm",
            "gravity": "center",
            "flex": 6
          },
          {
            "type": "button",
            "action": buttonAction,
            "style": "primary",
            "height": "sm",
            "flex": 4
          }
        ]
      });
    });
  }

  return {
    "type": "flex",
    "altText": `ตารางว่างสำหรับ ${dateLabel}`,
    "contents": {
      "type": "bubble",
      "body": {
        "type": "box",
        "layout": "vertical",
        "contents": contents
      }
    }
  };
}

/**
 * การ์ดเลือกวันที่สำหรับเลื่อนนัด
 */
function createDatePickerFlex(eventId, summary) {
  return {
    "type": "flex",
    "altText": `เลื่อนนัด: ${summary}`,
    "contents": {
      "type": "bubble",
      "body": {
        "type": "box",
        "layout": "vertical",
        "contents": [
          { "type": "text", "text": "⏰ เลื่อนนัดหมาย", "weight": "bold", "size": "lg", "color": "#4285F4" },
          { "type": "text", "text": `เรื่อง: ${summary}`, "size": "sm", "margin": "sm", "wrap": true },
          { "type": "text", "text": "เจ้านายต้องการเลื่อนไปเป็นวันไหนดีคะ?", "size": "sm", "margin": "lg", "color": "#666666" }
        ]
      },
      "footer": {
        "type": "box",
        "layout": "vertical",
        "spacing": "sm",
        "contents": [
          {
            "type": "button",
            "action": {
              "type": "postback",
              "label": "วันนี้",
              "data": `action=select_reschedule_date&id=${eventId}&date=today`,
              "displayText": "เลื่อนเป็นวันนี้ค่ะ"
            },
            "style": "primary",
            "color": "#4285F4"
          },
          {
            "type": "button",
            "action": {
              "type": "postback",
              "label": "พรุ่งนี้",
              "data": `action=select_reschedule_date&id=${eventId}&date=tomorrow`,
              "displayText": "เลื่อนเป็นพรุ่งนี้ค่ะ"
            },
            "style": "secondary"
          },
          {
            "type": "button",
            "action": {
              "type": "datetimepicker",
              "label": "เลือกวันอื่น...",
              "data": `action=select_reschedule_date&id=${eventId}`,
              "mode": "date",
              "initial": formatInTimeZone(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd')
            },
            "style": "link"
          }
        ]
      }
    }
  };
}

module.exports = {
  createSummaryFlex,
  createReminderFlex,
  createConflictFlex,
  createSuccessFlex,
  createCalendarListFlex,
  createFreeSlotsFlex,
  createDatePickerFlex,
  createTravelPlanFlex
};
