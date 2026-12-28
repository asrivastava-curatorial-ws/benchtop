; Moving colours in 320 x 200 points: less than 200 bytes of program.
; Any key ends it.

        org 100h

        mov ax, 13h             ; 320 x 200, 256 colours
        int 10h
        mov ax, 0A000h          ; the memory of the screen
        mov es, ax

; a palette that goes round without a seam
        mov dx, 3C8h
        xor ax, ax
        out dx, al
        inc dx
        xor cx, cx              ; CX counts the colours
colour: mov bx, cx
        call bright             ; red
        mov bx, cx
        add bx, 85
        call bright             ; green
        mov bx, cx
        add bx, 170
        call bright             ; blue
        inc cx
        cmp cx, 256
        jne colour

        fninit
picture:
        xor di, di
        mov dx, 0               ; DX the line
line:   mov cx, 0               ; CX the column
dot:    mov bx, cx
        add bx, bp              ; BP the time
        call wave
        mov si, ax
        mov bx, dx
        add bx, bx
        sub bx, bp
        call wave
        add si, ax
        mov bx, cx
        add bx, dx
        add bx, bp
        shr bx, 1
        call wave
        add ax, si
        stosb
        inc cx
        cmp cx, 320
        jne dot
        inc dx
        cmp dx, 200
        jne line
        add bp, 3

        mov ah, 1               ; is there a key?
        int 16h
        jz  picture
        mov ah, 0
        int 16h
        mov ax, 3               ; back to text
        int 10h
        ret

; BX a place on the wave, AX its height: two parabolas look almost like a sine
wave:   mov al, bl
        and al, 127
        mov ah, 127
        sub ah, al
        mul ah
        mov al, ah
        mov ah, 0
        add ax, ax
        test bl, 128
        jz  up
        neg ax
up:     ret

; BL a place on the ring of colours: writes 0 to 63 to the card
bright: mov al, bl
        test al, 128
        jz  low1
        not al
low1:   and al, 127
        shr al, 1
        out dx, al
        ret
