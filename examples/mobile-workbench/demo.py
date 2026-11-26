"""Run this file from the phone; arguments can be set in task settings."""
import sys
from pathlib import Path

print("你好，手机工作台！")
print("Python:", sys.executable)
print("Working directory:", Path.cwd())
print("Arguments:", sys.argv[1:])
print("Squares:", [x * x for x in range(1, 6)])
