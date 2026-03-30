import pandas as pd
import sys
import os

def split_excel(file_path):
    # בדיקה שהקובץ קיים
    if not os.path.exists(file_path):
        print(f"Error: File '{file_path}' not found.")
        return

    # טעינת הקובץ
    print(f"Reading {file_path}...")
    df = pd.read_excel(file_path)

    # זיהוי העמודה הראשונה (לא משנה מה שמה)
    first_column = df.columns[0]
    unique_values = df[first_column].unique()

    print(f"Found {len(unique_values)} unique categories in column '{first_column}'.")

    # יצירת תיקיית פלט כדי לא לבלגן את שולחן העבודה
    output_dir = "split_files"
    if not os.path.exists(output_dir):
        os.makedirs(output_dir)

    # פיצול ושמירה
    for value in unique_values:
        # סינון הנתונים
        filtered_df = df[df[first_column] == value]
        
        # יצירת שם קובץ תקין (הסרת תווים בעייתיים אם יש)
        safe_value = str(value).replace("/", "-").replace("\\", "-")
        output_file = os.path.join(output_dir, f"{safe_value}.xlsx")
        
        filtered_df.to_excel(output_file, index=False)
        print(f"Saved: {output_file}")

    print("\nDone! All files are in the 'split_files' folder.")

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python split_excel.py <path_to_excel_file>")
    else:
        split_excel(sys.argv[1])