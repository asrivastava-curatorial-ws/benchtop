; The first program in assembler: a .COM file of a few bytes.
; DOS puts it at offset 100h of a segment and jumps there.

        org 100h

start:  mov ah, 09h             ; DOS: write the text at DS:DX, up to the $
        mov dx, text
        int 21h

next:   mov ah, 0               ; BIOS: wait for a key
        int 16h

        cmp al, 13              ; Enter ends the program
        je  done
        mov dl, al              ; every other key is shown
        mov ah, 02h
        int 21h
        jmp next

done:   mov ax, 4C00h           ; DOS: end, everything is well
        int 21h

text:   db "Hello from assembler. Type something; Enter ends.", 13, 10, "$"
