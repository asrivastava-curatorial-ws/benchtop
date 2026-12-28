; A program that needs no DOS: the computer itself loads these 512 bytes from a floppy.
; Built, it is a disk to start from. Every operating system begins like this.

        org 7C00h               ; the BIOS puts the first sector here

        xor ax, ax
        mov ds, ax
        mov ss, ax
        mov sp, 7C00h
        mov ax, 3               ; text, 80 x 25
        int 10h

        mov si, hello
        call write

        int 12h                 ; how much memory is there? AX in kB
        call number
        mov si, memory
        call write

again:  mov ah, 2               ; the clock: CH hours, CL minutes, DH seconds
        int 1Ah
        push dx
        push cx
        mov ah, 2               ; put the pen into line 6
        mov bh, 0
        mov dx, 0602h
        int 10h
        pop cx
        mov al, ch
        call two
        mov al, ':'
        call letter
        mov al, cl
        call two
        mov al, ':'
        call letter
        pop dx
        mov al, dh
        call two
        jmp again

two:    push ax                 ; AL holds two digits of four bits
        shr al, 4
        add al, '0'
        call letter
        pop ax
        and al, 15
        add al, '0'
letter: mov ah, 0Eh             ; BIOS: write the letter in AL
        mov bx, 7
        int 10h
        ret

write:  lodsb                   ; the text at SI, up to a zero
        test al, al
        jz  .end
        call letter
        jmp write
.end:   ret

number: mov bx, 10              ; AX as a number, digit by digit from the stack
        xor cx, cx
.next:  xor dx, dx
        div bx
        push dx
        inc cx
        test ax, ax
        jnz .next
.out:   pop ax
        add al, '0'
        call letter
        loop .out
        ret

hello:  db 13, 10, "  No DOS here: this computer runs 512 bytes from a disk.", 13, 10, 13, 10, "  ", 0
memory: db " kB of memory, and the time is", 0

        times 510 - ($ - $$) db 0
        dw 0AA55h               ; without this mark the BIOS does not start it
