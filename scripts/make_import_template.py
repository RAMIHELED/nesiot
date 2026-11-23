from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.comments import Comment

wb = Workbook()
HEAD = PatternFill("solid", fgColor="1F6FEB")
REQ = PatternFill("solid", fgColor="0B4FB8")
thin = Side(style="thin", color="C9CED6")
F = "Arial"

def sheet(ws, cols, rows=300):
    ws.sheet_view.rightToLeft = True
    ws.freeze_panes = "A2"
    for i, (title, width, req, note, fmt) in enumerate(cols, start=1):
        c = ws.cell(row=1, column=i, value=title + (" *" if req else ""))
        c.font = Font(name=F, bold=True, color="FFFFFF", size=11)
        c.fill = REQ if req else HEAD
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        c.border = Border(bottom=thin, left=thin, right=thin, top=thin)
        if note:
            c.comment = Comment(note, "נסיעות")
        col = c.column_letter
        ws.column_dimensions[col].width = width
        for r in range(2, rows + 2):
            cell = ws.cell(row=r, column=i)
            cell.font = Font(name=F, size=11)
            cell.alignment = Alignment(horizontal="right")
            if fmt: cell.number_format = fmt
    ws.row_dimensions[1].height = 30

def dv_list(ws, col, values, rows=300):
    dv = DataValidation(type="list", formula1='"' + ",".join(values) + '"', allow_blank=True)
    ws.add_data_validation(dv)
    dv.add(f"{col}2:{col}{rows+1}")

# --- instructions ---
ins = wb.active
ins.title = "הוראות"
ins.sheet_view.rightToLeft = True
ins.column_dimensions["A"].width = 95
lines = [
    ("קובץ ייבוא – מערכת ניהול נסיעות", "title"),
    ("", None),
    ("איך ממלאים", "h"),
    ("1. בכל לשונית (נהגים, לקוחות, מחירון) שורה אחת לכל פריט. אפשר למלא רק חלק מהלשוניות.", None),
    ("2. עמודות עם כוכבית * הן חובה. שאר העמודות אפשר להשאיר ריקות.", None),
    ("3. לא משנים את שורת הכותרות. אפשר להעתיק נתונים מקובץ אחר ולהדביק מתחת לכותרות (הדבקה כערכים).", None),
    ("4. טלפון: נייד ישראלי, למשל 050-1234567. אצל לקוחות מותר גם טלפון קווי.", None),
    ("", None),
    ("איך טוענים", "h"),
    ("באפליקציה: הגדרות ← ייבוא מאקסל ← בחירת הקובץ. לפני הטעינה מוצגת בדיקה: מה יתווסף, מה יתעדכן ואילו שורות לא תקינות.", None),
    ("", None),
    ("מה קורה עם מה שכבר קיים", "h"),
    ("נהג שכבר קיים (לפי טלפון, או לפי שם) מתעדכן – רק בשדות שמילאתם. השאר לא משתנה.", None),
    ("לקוח שכבר קיים (לפי טלפון, או לפי שם אם אין טלפון) מתעדכן באותה צורה.", None),
    ("מסלול במחירון שכבר קיים לאותו לקוח מתעדכן במחיר החדש. אפשר לטעון את אותו קובץ שוב בלי ליצור כפילויות.", None),
    ("", None),
    ("מחירון", "h"),
    ("עמודת 'לקוח' ריקה = מחיר כללי לכל הלקוחות. אם רשום לקוח, השם חייב להיות זהה לשם בלשונית הלקוחות או באפליקציה.", None),
    ("", None),
    ("דוגמאות", "h"),
    ("נהג: משה כהן | 052-1234567 | כן | סקודה סופרב | 12-345-67 | 5 | עובד רק בבקרים", None),
    ("לקוח: חברת אלפא בע\"מ | 03-1234567 | office@alpha.co.il | חברה | חשבונית בסוף חודש", None),
    ("מחירון: חברת אלפא בע\"מ | תל אביב | נתב\"ג | 180 | 140", None),
]
for i, (t, kind) in enumerate(lines, start=1):
    c = ins.cell(row=i, column=1, value=t or None)
    c.alignment = Alignment(horizontal="right", wrap_text=True)
    if kind == "title": c.font = Font(name=F, bold=True, size=16, color="1F6FEB")
    elif kind == "h": c.font = Font(name=F, bold=True, size=12)
    else: c.font = Font(name=F, size=11)

# --- drivers ---
ws = wb.create_sheet("נהגים")
sheet(ws, [
    ("שם", 22, True, None, None),
    ("טלפון נייד", 16, True, "נייד ישראלי, למשל 050-1234567", "@"),
    ("פעיל", 9, False, "כן / לא. ריק = כן", None),
    ("דגם רכב", 18, False, None, None),
    ("מספר רכב", 14, False, None, "@"),
    ("מקומות", 10, False, "מספר נוסעים. ריק = 5", "0"),
    ("הערות", 34, False, None, None),
])
dv_list(ws, "C", ["כן", "לא"])
dv = DataValidation(type="whole", operator="between", formula1="1", formula2="60", allow_blank=True)
ws.add_data_validation(dv); dv.add("F2:F301")

# --- customers ---
ws = wb.create_sheet("לקוחות")
sheet(ws, [
    ("שם", 26, True, None, None),
    ("טלפון", 16, False, None, "@"),
    ("מייל", 26, False, None, None),
    ("סוג", 10, False, "פרטי / חברה. ריק = פרטי", None),
    ("הערות", 34, False, None, None),
], rows=1000)
dv_list(ws, "D", ["פרטי", "חברה"], rows=1000)

# --- prices ---
ws = wb.create_sheet("מחירון")
sheet(ws, [
    ("לקוח", 26, False, "ריק = מחיר כללי לכל הלקוחות", None),
    ("מאיפה", 22, True, None, None),
    ("לאן", 22, True, None, None),
    ("מחיר ללקוח", 13, False, "בשקלים", "#,##0"),
    ("עלות נהג", 12, False, "כמה משלמים לקבלן", "#,##0"),
], rows=1000)

wb.active = 1
wb.save("/home/claude/nesiot/web/public/templates/import.xlsx")
print("ok")
