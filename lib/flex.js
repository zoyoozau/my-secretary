const { formatInTimeZone } = require('date-fns-tz');
const { parseISO } = require('date-fns');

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
                  "label": "✅ เสร็จแล้ว",
                  "data": `action=done_task&id=${task.id}`,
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
    "altText": "รายการสรุปงานวันนี้ค่ะ",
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

module.exports = {
  createSummaryFlex
};
