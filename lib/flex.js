const { formatInTimeZone } = require('date-fns-tz');
const { parseISO } = require('date-fns');

/**
 * สรุปนัดหมายและงานค้าง
 */
function createSummaryFlex(notionTasks, calendarEvents, title = "รายการสำหรับวันนี้ค่ะ") {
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
          "height": "sm"
        });
      }
      
      if (event.hangoutLink) {
        eventButtons.push({
          "type": "button",
          "action": {
            "type": "uri",
            "label": "💻 เข้าประชุม",
            "uri": event.hangoutLink
          },
          "style": "link",
          "height": "sm"
        });
      }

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
          ...(eventButtons.length > 0 ? [{
            "type": "box",
            "layout": "horizontal",
            "margin": "sm",
            "contents": eventButtons
          }] : [])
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
            "text": "🔔 แจ้งเตือนล่วงหน้าค่ะ",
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
 * การ์ดแจ้งนัดซ้อน (Conflict)
 */
function createConflictFlex(newTitle, conflicts) {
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
              "type": "message",
              "label": "ลงนัดเลย",
              "text": "ยืนยันลงนัดนี้แม้จะซ้อนกัน"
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

module.exports = {
  createSummaryFlex,
  createReminderFlex,
  createConflictFlex,
  createSuccessFlex
};
